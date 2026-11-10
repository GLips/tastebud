/**
 * `propose-trigger`: the trigger backfill. Proposes a pending revision of an accepted inject-kind
 * derivation that only adds or changes its trigger; statement, evidence, subject and effective scope
 * are copied. Agents can't decide, so the owner ratifies each one in the inbox like any revision.
 */
import { Effect, Schema } from "effect";

import { requireLiveDerivedKind } from "#core/domains/kind-catalog/index.ts";
import { scopeGroupKey } from "#core/domains/places/index.ts";
import {
  derivationById,
  derivationStateOf,
  resolveDerivationRef,
  resolveEvidenceRef,
} from "#core/domains/record-snapshot/index.ts";
import type { ViewSource } from "#core/domains/record-views/index.ts";
import { proposedScopeOf } from "#core/domains/records/index.ts";
import { findRepeatMatches, supersessionLineageOf } from "#core/domains/repeat-detection/index.ts";
import { requireAgentActor, type TasteCaller } from "#core/domains/taste-caller/index.ts";
import { TasteStore } from "#core/features/record-store/index.server.ts";
import { TrimmedText } from "#core/shared/input-text.ts";
import { InvalidTasteInput } from "#core/shared/invalid-taste-input.ts";

import { appendDerivationProposal } from "./propose.ts";

export const ProposeTriggerInput = Schema.Struct({
  ref: TrimmedText.annotate({ description: "An accepted derivation of a kind the hook injects" }),
  trigger: TrimmedText.annotate({
    description: 'The moment it applies, one line ("when/before/after …")',
  }),
});
export type ProposeTriggerInput = typeof ProposeTriggerInput.Type;

export const proposeDerivationTrigger = Effect.fn("proposals.proposeDerivationTrigger")(function* (
  input: ProposeTriggerInput,
  caller: TasteCaller,
) {
  const store = yield* TasteStore;
  const { catalog } = store.config;
  const proposedBy = yield* requireAgentActor(caller, "propose-trigger");
  const snapshot = yield* store.snapshot;
  const view: ViewSource = { snapshot, catalog };
  const target = yield* resolveDerivationRef(snapshot, input.ref);
  const kind = yield* requireLiveDerivedKind(catalog, target);
  const state = derivationStateOf(snapshot, target);
  if (state.status !== "accepted")
    return yield* new InvalidTasteInput({
      problems: [
        `ref: ${target.id} is ${state.status}; only an accepted ${kind.singular} gets a trigger revision (the owner sets a pending one's trigger as they accept it)`,
      ],
    });
  if (state.effectiveTrigger === input.trigger)
    return yield* new InvalidTasteInput({ problems: [`trigger: ${target.id} already has this trigger`] });

  const scope = state.effectiveScope;
  // Near repeats the target already got past (its own `despite`, its accept's acknowledgements) stay
  // answered for its revision; anything newer still blocks.
  const answered = new Set([...(target.despite ?? []), ...(state.acceptingDecision?.acknowledges ?? [])]);
  const blocking = findRepeatMatches(view, {
    kind: kind.key,
    statement: target.statement,
    scope,
    excludeIds: supersessionLineageOf(snapshot, target.id),
  }).blocking;
  const despite = blocking.flatMap((match) => {
    const derivation = answered.has(match.id) ? derivationById(snapshot, match.id) : undefined;
    return derivation === undefined ? [] : [derivation];
  });
  const evidenceOf = (ids: ReadonlyArray<string>) => Effect.forEach(ids, (id) => resolveEvidenceRef(snapshot, id));
  return yield* appendDerivationProposal(
    view,
    kind,
    {
      statement: target.statement,
      scope,
      supports: yield* evidenceOf(target.supports),
      contradicts: yield* evidenceOf(target.contradicts ?? []),
      supersedes: target,
      despite,
    },
    {
      trigger: input.trigger,
      scopeSource: scopeGroupKey(scope) === scopeGroupKey(proposedScopeOf(target)) ? target.scope_source : "explicit",
      subject: target.subject,
      proposedBy,
      reasoning: `Adds a trigger for the recall judge; the statement, evidence and scope are unchanged from ${target.id}.`,
      despiteCase: despite.length > 0 ? `Already answered when ${target.id} was proposed or accepted.` : undefined,
    },
  );
});
