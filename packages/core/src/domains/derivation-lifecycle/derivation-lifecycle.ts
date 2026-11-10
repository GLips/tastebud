/**
 * Status and effective scope, replayed from decisions on every read and never stored. The rules are
 * the same for every kind; a kind's `acceptLabel` changes wording only.
 */
import type { DerivationScope } from "#core/domains/places/index.ts";
import {
  type DecisionRecord,
  type DerivationRecord,
  proposedScopeOf,
  scopeFromFields,
} from "#core/domains/records/index.ts";
import type { DecisionOutcome, DerivationStatus } from "#core/domains/taste-vocabulary/index.ts";
import { compareIsoTimes } from "#core/shared/iso-times.ts";

export interface DerivationState {
  readonly status: DerivationStatus;
  /** Every decision targeting the derivation, oldest first, including ones that had no effect. */
  readonly decisions: ReadonlyArray<DecisionRecord>;
  /** The decision that produced the current base status. */
  readonly decidingDecision: DecisionRecord | undefined;
  /** The latest accept, kept after a rejection, retraction or supersession; a reopen drops it. */
  readonly acceptingDecision: DecisionRecord | undefined;
  /** The latest accept's scope override when it has one, otherwise the proposed scope. */
  readonly effectiveScope: DerivationScope;
  /** The latest accept's trigger when it has one, otherwise the proposed trigger, if any. */
  readonly effectiveTrigger: string | undefined;
  /** Ids of accepted derivations whose `supersedes` names this one. */
  readonly supersededBy: ReadonlyArray<string>;
}

/** The scope a derivation governs with: an accept's override, else what was proposed. */
const effectiveScopeOf = (
  derivation: DerivationRecord,
  acceptingDecision: DecisionRecord | undefined,
): DerivationScope =>
  acceptingDecision?.scope === undefined
    ? proposedScopeOf(derivation)
    : scopeFromFields({
        scope: acceptingDecision.scope,
        ...(acceptingDecision.places && { places: acceptingDecision.places }),
      });

type BaseStatus = "pending" | "accepted" | "rejected" | "retracted";

export interface DerivationLookup {
  readonly statusOf: (id: string) => DerivationStatus | undefined;
  readonly kindOf: (id: string) => string | undefined;
}

/**
 * Why a decision is or isn't valid at that moment. Shared by the write-time check and the replay, so a
 * file that slipped past the lock has no effect. The owner may change their mind any time, except on
 * a superseded derivation: its accepted revision governs in its place, so decide on that instead.
 */
export const decisionInvalidReason = (
  outcome: DecisionOutcome,
  derivation: DerivationRecord,
  lookup: DerivationLookup,
): string | undefined => {
  const status = lookup.statusOf(derivation.id);
  if (status === "superseded")
    return `this ${derivation.kind} is superseded by its accepted revision; decide on the revision instead`;
  if (outcome === "retract")
    return status === "accepted" ? undefined : `only an accepted ${derivation.kind} can be retracted (it is ${status})`;
  // Rejecting a rejected derivation again restates the reason: the latest reject's reason governs.
  if (outcome === "reject") return undefined;
  if (outcome === "reopen") return status === "pending" ? `this ${derivation.kind} is already pending` : undefined;
  // Accepting an accepted derivation again is the owner moving it: the latest accept's scope governs.
  if (status === "accepted" || derivation.supersedes === undefined) return undefined;
  if (lookup.kindOf(derivation.supersedes) !== derivation.kind)
    return `it supersedes ${derivation.supersedes}, which is not a ${derivation.kind}`;
  // A retracted target has nothing left to replace, so accepting its revision stands on its own.
  const replaced = lookup.statusOf(derivation.supersedes);
  if (replaced !== "accepted" && replaced !== "retracted")
    return `it supersedes ${derivation.supersedes}, which is ${replaced}, not accepted`;
  return undefined;
};

const sortDecisions = (decisions: ReadonlyArray<DecisionRecord>): Array<DecisionRecord> =>
  [...decisions].sort((left, right) => compareIsoTimes(left.at, right.at) || left.id.localeCompare(right.id));

const BASE_STATUS_BY_OUTCOME: Record<DecisionOutcome, BaseStatus> = {
  accept: "accepted",
  reject: "rejected",
  retract: "retracted",
  reopen: "pending",
};

/** Replays every decision in time order. Decisions on missing targets are ignored. */
export const deriveDerivationStates = (
  derivations: ReadonlyArray<DerivationRecord>,
  decisions: ReadonlyArray<DecisionRecord>,
): Map<string, DerivationState> => {
  const byId = new Map(derivations.map((derivation) => [derivation.id, derivation]));
  const base = new Map<string, BaseStatus>(derivations.map((derivation) => [derivation.id, "pending"]));
  const deciding = new Map<string, DecisionRecord>();
  const accepting = new Map<string, DecisionRecord>();
  const history = new Map<string, Array<DecisionRecord>>();
  const supersedersById = new Map<string, Array<DerivationRecord>>();
  for (const derivation of derivations) {
    if (derivation.supersedes === undefined) continue;
    supersedersById.set(derivation.supersedes, [...(supersedersById.get(derivation.supersedes) ?? []), derivation]);
  }

  const acceptedSupersedersOf = (id: string) =>
    (supersedersById.get(id) ?? [])
      .filter((derivation) => base.get(derivation.id) === "accepted")
      .map((derivation) => derivation.id);
  const lookup: DerivationLookup = {
    statusOf: (id) => {
      const status = base.get(id);
      return status === "accepted" && acceptedSupersedersOf(id).length > 0 ? "superseded" : status;
    },
    kindOf: (id) => byId.get(id)?.kind,
  };

  for (const decision of sortDecisions(decisions)) {
    const derivation = byId.get(decision.target);
    if (derivation === undefined) continue;
    history.set(derivation.id, [...(history.get(derivation.id) ?? []), decision]);
    if (decisionInvalidReason(decision.outcome, derivation, lookup) !== undefined) continue;
    base.set(derivation.id, BASE_STATUS_BY_OUTCOME[decision.outcome]);
    deciding.set(derivation.id, decision);
    if (decision.outcome === "accept") accepting.set(derivation.id, decision);
    // Back in the inbox, it is decided afresh against what was proposed.
    if (decision.outcome === "reopen") accepting.delete(derivation.id);
  }

  return new Map(
    derivations.map((derivation) => [
      derivation.id,
      {
        status: lookup.statusOf(derivation.id) ?? "pending",
        decisions: history.get(derivation.id) ?? [],
        decidingDecision: deciding.get(derivation.id),
        acceptingDecision: accepting.get(derivation.id),
        effectiveScope: effectiveScopeOf(derivation, accepting.get(derivation.id)),
        effectiveTrigger: accepting.get(derivation.id)?.trigger ?? derivation.trigger,
        supersededBy: acceptedSupersedersOf(derivation.id),
      },
    ]),
  );
};
