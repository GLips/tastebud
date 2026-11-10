/**
 * Placeholder for the judge feature's runner, so `hook-preview` builds against the contract alone.
 * Warning: the merge replaces this file with the real runner (`claude -p`, prompt v3, decoding);
 * nothing else may import it.
 */
import { Effect } from "effect";

import type { RecallJudgeInput, RecallJudgeResult } from "#core/domains/recall-judge/index.ts";
import {
  type RecallJudgeOutputInvalid,
  RecallJudgeRunFailed,
  type RecallJudgeTimedOut,
} from "#core/shared/recall-judge-failures.ts";

export type RecallJudgeFailure = RecallJudgeRunFailed | RecallJudgeTimedOut | RecallJudgeOutputInvalid;

export const runRecallJudge: (input: RecallJudgeInput) => Effect.Effect<RecallJudgeResult, RecallJudgeFailure> =
  Effect.fn("recall.runRecallJudge")(function* (_input: RecallJudgeInput) {
    return yield* new RecallJudgeRunFailed({ problem: "the judge runner is not merged into this build" });
  });
