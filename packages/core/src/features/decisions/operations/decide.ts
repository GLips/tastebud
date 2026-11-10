/**
 * `decide`: a human's accept, reject or retract. Reached only through the review server and the
 * seed, from any status `decisionInvalidReason` allows. An accept may amend the scope and the
 * trigger, and re-runs the repeat check against a changed scope. Accepting an accepted one again edits it in place.
 */
import { Effect, Schema } from "effect";

import { decisionInvalidReason, type DerivationLookup } from "#core/domains/derivation-lifecycle/index.ts";
import { readScopeOverride } from "#core/domains/derivation-scope/index.ts";
import { requireLiveDerivedKind, triggerKindProblem } from "#core/domains/kind-catalog/index.ts";
import { type DerivationScope, scopeGroupKey, scopePlacesOf } from "#core/domains/places/index.ts";
import {
  derivationById,
  derivationStateOf,
  resolveDerivationRef,
  type StoreSnapshot,
} from "#core/domains/record-snapshot/index.ts";
import { buildDerivationView, type ViewSource } from "#core/domains/record-views/index.ts";
import {
  type DecisionRecord,
  type DerivationRecord,
  proposedScopeOf,
  SCHEMA_VERSION,
} from "#core/domains/records/index.ts";
import { DecisionOutcomeSchema } from "#core/domains/taste-vocabulary/index.ts";
import { TasteStore } from "#core/features/record-store/index.server.ts";
import { homeDirectory } from "#core/infrastructure/home-directory.ts";
import { stampNewRecord } from "#core/infrastructure/record-ids.ts";
import { withStoreLock } from "#core/infrastructure/store-lock.ts";
import { OptionalTrimmedText, OptionalTrimmedTextList, TrimmedText } from "#core/shared/input-text.ts";
import { InvalidTasteInput } from "#core/shared/invalid-taste-input.ts";

import { DecisionNotAllowed, WideningNeedsAcknowledgement } from "../errors.ts";
import { DecideScopeFields, unacknowledgedMatches } from "./accept-preview.ts";

export const DecideDerivationInput = Schema.Struct({
  ref: TrimmedText.annotate({ description: "The derivation to decide" }),
  outcome: DecisionOutcomeSchema,
  reason: OptionalTrimmedText.annotate({ description: "Required for reject" }),
  ...DecideScopeFields,
  acknowledges: OptionalTrimmedTextList.annotate({
    description: "Accept only: blocking near repeats the human accepts anyway",
  }),
  trigger: OptionalTrimmedText.annotate({
    description: "Accept only: the trigger from now on, in place of the proposed one; one line",
  }),
});
export type DecideDerivationInput = typeof DecideDerivationInput.Type;

const lookupIn = (snapshot: StoreSnapshot): DerivationLookup => ({
  statusOf: (id) => {
    const derivation = derivationById(snapshot, id);
    return derivation === undefined ? undefined : derivationStateOf(snapshot, derivation).status;
  },
  kindOf: (id) => derivationById(snapshot, id)?.kind,
});

const checkDecisionFields = (input: DecideDerivationInput) => {
  const problems: Array<string> = [];
  if (input.outcome === "reject" && input.reason === undefined) problems.push("reason: a rejection needs a reason");
  if (input.outcome !== "accept" && (input.scope !== undefined || input.places !== undefined))
    problems.push("scope: only an accept may amend the scope");
  if (input.outcome !== "accept" && input.acknowledges !== undefined)
    problems.push("acknowledges: only an accept acknowledges near repeats");
  if (input.outcome !== "accept" && input.trigger !== undefined)
    problems.push("trigger: only an accept may set the trigger");
  return problems.length > 0 ? Effect.fail(new InvalidTasteInput({ problems })) : Effect.void;
};

/**
 * An accept's checks: it must change something on an accepted one, and every near repeat its scope
 * newly overlaps is acknowledged, no more. Answers the near repeats the decision records as acknowledged.
 */
const checkAcceptance = Effect.fn("decisions.checkAcceptance")(function* (
  view: ViewSource,
  derivation: DerivationRecord,
  accept: {
    readonly settled: DerivationScope;
    readonly trigger: string | undefined;
    readonly acknowledges: ReadonlyArray<DerivationRecord>;
  },
) {
  const state = derivationStateOf(view.snapshot, derivation);
  const scopeKept =
    state.status === "accepted" && scopeGroupKey(accept.settled) === scopeGroupKey(state.effectiveScope);
  if (scopeKept && (accept.trigger ?? derivation.trigger) === state.effectiveTrigger)
    return yield* new DecisionNotAllowed({
      target: derivation.id,
      statement: derivation.statement,
      outcome: "accept",
      status: state.status,
      problem: "it is already accepted with this scope and trigger",
    });
  // A trigger edit in place widens nothing, so the near repeats the last accept settled stay settled:
  // it carries them, and naming them again (as an undo restoring that accept does) is no stray.
  const settled = scopeKept ? (state.acceptingDecision?.acknowledges ?? []) : [];
  const pending = scopeKept ? [] : unacknowledgedMatches(view, derivation, accept.settled);
  const acknowledged = new Set(accept.acknowledges.map((record) => record.id));
  const missing = pending.filter((match) => !acknowledged.has(match.id));
  if (missing.length > 0)
    return yield* new WideningNeedsAcknowledgement({
      target: derivation.id,
      statement: derivation.statement,
      matches: missing,
    });
  const allowedIds = new Set([...pending.map((match) => match.id), ...settled]);
  const stray = accept.acknowledges.filter((record) => !allowedIds.has(record.id));
  if (stray.length > 0)
    return yield* new InvalidTasteInput({
      problems: stray.map(
        (record) => `acknowledges: ${record.id} is not a near repeat this accept must acknowledge; leave it out`,
      ),
    });
  return scopeKept ? settled : accept.acknowledges.map((record) => record.id);
});

/** Set by the operation from its caller: the process writing on the human's behalf, e.g. the seed. */
export interface DecideDerivationOptions {
  readonly writtenBy?: string | undefined;
}

/** Records a human decision after rechecking validity under the lock. Stale decisions fail with DecisionNotAllowed. */
export const decideDerivation = Effect.fn("decisions.decideDerivation")(function* (
  input: DecideDerivationInput,
  options: DecideDerivationOptions = {},
) {
  const store = yield* TasteStore;
  const { config } = store;
  yield* checkDecisionFields(input);
  const override = yield* readScopeOverride(input, homeDirectory());
  return yield* withStoreLock(
    store.root,
    "decide",
    Effect.gen(function* () {
      const snapshot = yield* store.snapshot;
      const view: ViewSource = { snapshot, catalog: config.catalog };
      const derivation = yield* resolveDerivationRef(snapshot, input.ref);
      const kind = yield* requireLiveDerivedKind(config.catalog, derivation);
      const triggerProblem = triggerKindProblem(kind, input.trigger);
      if (triggerProblem !== undefined) return yield* new InvalidTasteInput({ problems: [triggerProblem] });
      const state = derivationStateOf(snapshot, derivation);
      // An accept that names no trigger keeps the owner's last one, so moving the scope never drops it.
      const trigger = input.outcome === "accept" ? (input.trigger ?? state.acceptingDecision?.trigger) : undefined;
      const invalid = decisionInvalidReason(input.outcome, derivation, lookupIn(snapshot));
      if (invalid !== undefined)
        return yield* new DecisionNotAllowed({
          target: derivation.id,
          statement: derivation.statement,
          outcome: input.outcome,
          status: state.status,
          problem: invalid,
        });
      const acknowledges = yield* Effect.forEach(input.acknowledges ?? [], (ref) =>
        resolveDerivationRef(snapshot, ref),
      );
      if (input.outcome === "reject") {
        if (state.status === "rejected" && state.decidingDecision?.reason === input.reason)
          return yield* new DecisionNotAllowed({
            target: derivation.id,
            statement: derivation.statement,
            outcome: input.outcome,
            status: state.status,
            problem: "it is already rejected for that reason",
          });
      }
      const acknowledged =
        input.outcome === "accept"
          ? yield* checkAcceptance(view, derivation, {
              settled: override ?? proposedScopeOf(derivation),
              trigger,
              acknowledges,
            })
          : [];
      const stamp = yield* stampNewRecord;
      const decision: DecisionRecord = {
        id: stamp.id,
        type: "Decision",
        schema_version: SCHEMA_VERSION,
        target: derivation.id,
        outcome: input.outcome,
        by: config.owner,
        at: stamp.at,
        ...(input.reason !== undefined && { reason: input.reason }),
        ...(override !== undefined && { scope: override.scope }),
        ...(override?.scope === "places" && { places: scopePlacesOf(override) }),
        ...(acknowledged.length > 0 && { acknowledges: [...acknowledged] }),
        ...(trigger !== undefined && { trigger }),
        ...(options.writtenBy !== undefined && { via: options.writtenBy }),
      };
      yield* store.write(decision);
      return {
        decision,
        derivation: buildDerivationView({ snapshot: yield* store.snapshot, catalog: config.catalog }, derivation),
      };
    }),
  );
});
