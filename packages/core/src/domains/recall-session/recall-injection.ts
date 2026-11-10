/**
 * The block a session hands the agent with the judge's picks: the accepted beliefs that bear on its
 * next step, and an ask to say when one changed what it did, so the owner sees recall at work.
 */
import { type RecallJudgePick, recallJudgePicksToDeliver } from "#core/domains/recall-judge/index.ts";

import type { RecallPickDiscardReason } from "./recall-pick-log.ts";

/** The whole block, header included, stays within this many characters. */
const RECALL_INJECTION_BUDGET_CHARS = 4096;

const RECALL_INJECTION_HEADER =
  "Tastebud: preferences the user accepted that bear on your next step. Apply them where they fit; the user's current explicit request takes precedence. When one changes what you do, say so in one line.";

export interface RecallInjectedBelief {
  readonly id: string;
  readonly statement: string;
}

export const renderRecallInjection = (beliefs: ReadonlyArray<RecallInjectedBelief>): string =>
  [RECALL_INJECTION_HEADER, ...beliefs.map((belief) => `- ${belief.statement}`)].join("\n");

/** A judge pick with the statement it names, and what becomes of it: sent, or why it is held back. */
export interface RecallJudgedPick extends RecallJudgePick {
  readonly statement: string;
  readonly fate: "sent" | RecallPickDiscardReason;
}

export interface RecallJudgePickSelection {
  /** What the block carries, most confident first. */
  readonly sent: ReadonlyArray<RecallJudgedPick>;
  /** Every pick, in the judge's order. */
  readonly picks: ReadonlyArray<RecallJudgedPick>;
}

/**
 * Which of a judge run's picks a session sends: those over the threshold, most confident first,
 * while the block fits its budget. `hook judge` and `hook preview` both apply it.
 */
export const selectRecallJudgePicks = (
  picks: ReadonlyArray<RecallJudgePick>,
  beliefs: ReadonlyArray<RecallInjectedBelief>,
): RecallJudgePickSelection => {
  const statements = new Map(beliefs.map((belief) => [belief.id, belief.statement]));
  const withStatement = (pick: RecallJudgePick) => ({ ...pick, statement: statements.get(pick.id) ?? "" });
  const sent: Array<RecallJudgedPick> = [];
  const overBudget = new Set<string>();
  for (const pick of recallJudgePicksToDeliver(picks)) {
    const candidate: RecallJudgedPick = { ...withStatement(pick), fate: "sent" };
    if (renderRecallInjection([...sent, candidate]).length <= RECALL_INJECTION_BUDGET_CHARS) sent.push(candidate);
    else overBudget.add(pick.id);
  }
  const sentIds = new Set(sent.map((pick) => pick.id));
  const fateOf = (id: string): RecallJudgedPick["fate"] => {
    if (sentIds.has(id)) return "sent";
    return overBudget.has(id) ? "output-budget" : "below-threshold";
  };
  return { sent, picks: picks.map((pick) => ({ ...withStatement(pick), fate: fateOf(pick.id) })) };
};
