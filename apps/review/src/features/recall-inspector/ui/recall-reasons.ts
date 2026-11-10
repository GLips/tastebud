/** Recall's outcomes in plain words: why an item was left out, how it reaches agents, what the judge did. */
import type { CatalogView } from "@tastebud/core/kind-catalog";
import type { RecallExplainItem } from "@tastebud/core/recall";
import type { RecallLoggedPick } from "@tastebud/core/recall-session";
import type { ExcludedRecallHit, RecallExclusionReason, RecallResult } from "@tastebud/core/record-views";

import type { KnownPlaces } from "#review/shared/known-places.ts";
import { capitalize, findKindView } from "#review/shared/ui/kind-identity.tsx";
import type { RecallOutcomeTone } from "#review/shared/ui/outcome-chip.tsx";

/** Why a matching item doesn't reach agents here, as a clause that reads after "but". */
const exclusionReason = (
  hit: Pick<ExcludedRecallHit, "kind" | "kindLabel" | "status" | "exclusion" | "effectiveScope">,
  catalog: CatalogView | undefined,
  known: KnownPlaces,
): string => {
  const kind = findKindView(catalog, hit.kind);
  const scope = hit.effectiveScope;
  const reasons: Record<RecallExclusionReason, string> = {
    "out-of-scope": `scoped to ${scope.scope === "global" ? "everywhere" : scope.places.map(known.labelOf).join(", ")}`,
    "never-policy": `${kind?.plural ?? hit.kindLabel} stay in your backlog, never sent`,
    pending: "still waiting for your decision",
    "history-not-requested": `${hit.status}; shown only when you include replaced and retracted`,
    "kind-not-selected": `${kind?.plural ?? hit.kind} are filtered out above`,
    "retired-kind": "its kind was removed from this store",
  };
  return reasons[hit.exclusion];
};

type RecallReachedItem = Exclude<RecallExplainItem, { outcome: "excluded" }>;

const RECALL_SECTION_WORDING: Record<RecallReachedItem["section"], (item: RecallReachedItem) => string> = {
  accepted: () => "Accepted.",
  rejected: () => "You rejected this; agents are told so, so they don't propose it again.",
  history: (item) => `${capitalize(item.status)}: shown because you included replaced and retracted.`,
};

/** Core's explanation of one item, in words: whether it reaches agents where the inspector stands, and how. */
export function recallExplanationLines(
  item: RecallExplainItem,
  catalog: CatalogView | undefined,
  known: KnownPlaces,
): ReadonlyArray<string> {
  if (item.outcome === "excluded") return [`Agents don't get it here: ${exclusionReason(item, catalog, known)}.`];
  const matched = item.explanation.matchedPlace;
  return [
    RECALL_SECTION_WORDING[item.section](item),
    matched === "global" ? "It applies everywhere." : `It applies in ${known.labelOf(matched)}.`,
    item.outcome === "injected"
      ? "The recall judge sends it when the agent's next step needs it, and agents can look it up."
      : "Agents get it when they look up matching words; it is never sent with a prompt here.",
  ];
}

/**
 * A row's outcome in Recall's answer: the chip's tone, a narrower word in that tone when the tone's own word
 * isn't enough ("History"), and the why in full. The row's status sits in its own column.
 */
export interface RecallOutcome {
  readonly tone: RecallOutcomeTone;
  readonly label?: string;
  readonly why?: string;
}

const placeWhy = (matched: string, known: KnownPlaces) =>
  matched === "global" ? "Applies everywhere" : `Applies in ${known.labelOf(matched)}`;

/**
 * Accepted and in scope: an inject kind goes out when the recall judge picks it for what the agent is about
 * to do, whatever the words; any other kind only when an agent asks.
 */
export const acceptedOutcome = (
  hit: Pick<RecallResult["accepted"][number], "kind" | "kindLabel" | "explanation">,
  catalog: CatalogView | undefined,
  known: KnownPlaces,
): RecallOutcome => {
  if (hit.explanation.policy === "inject")
    return {
      tone: "sent",
      label: "When picked",
      why: `${placeWhy(hit.explanation.matchedPlace, known)}; sent when the judge picks it`,
    };
  const kind = findKindView(catalog, hit.kind);
  return { tone: "on-request", why: `${capitalize(kind?.plural ?? hit.kindLabel)} are only given when an agent asks` };
};

/**
 * The hooks only ever send accepted items; a rejection reaches an agent through Recall's lookup, which
 * lists it as not accepted so the agent doesn't propose it again.
 */
export const rejectionOutcome = (hit: Pick<RecallResult["rejected"][number], "reason">): RecallOutcome => ({
  tone: "told-no",
  why: `An agent that looks this up hears you said no${hit.reason === undefined ? "" : `: “${hit.reason}”`}`,
});

// Only a scope holds an item back; every other exclusion is not sent, some with a narrower word.
const EXCLUSION_CHIPS: Record<RecallExclusionReason, Pick<RecallOutcome, "tone" | "label">> = {
  "out-of-scope": { tone: "held-back" },
  "never-policy": { tone: "not-sent" },
  pending: { tone: "not-sent" },
  "history-not-requested": { tone: "not-sent", label: "History" },
  "kind-not-selected": { tone: "not-sent", label: "Filtered out" },
  "retired-kind": { tone: "not-sent", label: "Retired kind" },
};

/** A match that doesn't reach agents here. */
export const exclusionOutcome = (
  hit: Pick<ExcludedRecallHit, "kind" | "kindLabel" | "status" | "exclusion" | "effectiveScope">,
  catalog: CatalogView | undefined,
  known: KnownPlaces,
): RecallOutcome => ({ ...EXCLUSION_CHIPS[hit.exclusion], why: capitalize(exclusionReason(hit, catalog, known)) });

export const HISTORY_OUTCOME: RecallOutcome = {
  tone: "not-sent",
  label: "History",
  why: "Shown because you included replaced and retracted",
};

/** Applies where the agent stands, but these words didn't bring it up. No why: the chip says it, row after row. */
export const UNMATCHED_OUTCOME: RecallOutcome = { tone: "not-matched" };

/** What became of one judged pick, as a chip and the why. */
export const loggedPickOutcome = (pick: RecallLoggedPick): RecallOutcome => {
  switch (pick.outcome) {
    case "delivered":
      return { tone: "sent" };
    case "stale":
      return { tone: "not-sent", label: "Stale", why: "The context was compacted before it could be sent" };
    case "discarded":
      switch (pick.discardedBecause) {
        case "already-delivered":
          return { tone: "not-sent", label: "Already sent", why: "Already sent since the last compaction" };
        case "output-budget":
          return { tone: "held-back", why: "Didn't fit in what one hook may send" };
        default:
          return { tone: "not-sent", label: "Unsure", why: "The judge wasn't confident enough to send it" };
      }
  }
};
