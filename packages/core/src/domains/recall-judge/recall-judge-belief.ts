import type { RecallJudgeBelief } from "./recall-judge-contract.ts";

/**
 * The judge reads the trigger in effect, which the owner may have set or edited at accept. It is
 * named `effectiveTrigger` so a raw derivation record, whose `trigger` is only the proposer's, can't be passed.
 */
export const recallJudgeBeliefOf = (belief: {
  readonly id: string;
  readonly statement: string;
  readonly effectiveTrigger: string | undefined;
}): RecallJudgeBelief =>
  belief.effectiveTrigger === undefined
    ? { id: belief.id, statement: belief.statement }
    : { id: belief.id, statement: belief.statement, trigger: belief.effectiveTrigger };
