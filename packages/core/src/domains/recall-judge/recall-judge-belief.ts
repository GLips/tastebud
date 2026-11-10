import type { DerivationRecord } from "#core/domains/records/index.ts";

import type { RecallJudgeBelief } from "./recall-judge-contract.ts";

/** Takes a record or any view that carries the same three fields. */
export const recallJudgeBeliefOfDerivation = (
  derivation: Pick<DerivationRecord, "id" | "statement" | "trigger">,
): RecallJudgeBelief =>
  derivation.trigger === undefined
    ? { id: derivation.id, statement: derivation.statement }
    : { id: derivation.id, statement: derivation.statement, trigger: derivation.trigger };
