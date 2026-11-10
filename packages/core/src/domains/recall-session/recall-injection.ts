/**
 * The block a session hands the agent with the judge's picks: the accepted beliefs that bear on its
 * next step, and an ask to say when one changed what it did, so the owner sees recall at work.
 */

/** The whole block, header included, stays within this many characters. */
export const RECALL_INJECTION_BUDGET_CHARS = 4096;

const RECALL_INJECTION_HEADER =
  "Tastebud: preferences the user accepted that bear on your next step. Apply them where they fit; the user's current explicit request takes precedence. When one changes what you do, say so in one line.";

export interface RecallInjectedBelief {
  readonly id: string;
  readonly statement: string;
}

export const renderRecallInjection = (beliefs: ReadonlyArray<RecallInjectedBelief>): string =>
  [RECALL_INJECTION_HEADER, ...beliefs.map((belief) => `- ${belief.statement}`)].join("\n");

export interface RecallInjectionSelection<B extends RecallInjectedBelief> {
  /** In the order given, each fitting the budget with those before it. */
  readonly sent: ReadonlyArray<B>;
  readonly overBudget: ReadonlyArray<B>;
}

/** Takes beliefs in order while the block fits, so give the most confident first. */
export const selectRecallInjection = <B extends RecallInjectedBelief>(
  beliefs: ReadonlyArray<B>,
): RecallInjectionSelection<B> => {
  const sent: Array<B> = [];
  const overBudget: Array<B> = [];
  for (const belief of beliefs)
    (renderRecallInjection([...sent, belief]).length <= RECALL_INJECTION_BUDGET_CHARS ? sent : overBudget).push(belief);
  return { sent, overBudget };
};
