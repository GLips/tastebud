/**
 * The pick log: what each judge run decided and what became of it, for `hook log` and the review
 * recall inspector. A drain writes one `judged` record per judge result it resolves; a judge that
 * fails writes a `judge-failed` record itself.
 */
import { Schema } from "effect";

import { RecallJudgePickSchema, RecallJudgeUsageSchema } from "#core/domains/recall-judge/index.ts";

/** The writer drops the oldest records past this many. */
export const RECALL_PICK_LOG_LIMIT = 500;

/**
 * `delivered`: sent to the agent. `discarded`: held back, see the reason. `stale`: the context was
 * compacted after the judge started, so its picks answered a context that no longer exists.
 */
export const RecallPickOutcomeSchema = Schema.Literals(["delivered", "discarded", "stale"]);
export type RecallPickOutcome = typeof RecallPickOutcomeSchema.Type;

/** `already-delivered` covers a parallel drain that claimed the belief first. */
export const RecallPickDiscardReasonSchema = Schema.Literals(["below-threshold", "already-delivered", "output-budget"]);
export type RecallPickDiscardReason = typeof RecallPickDiscardReasonSchema.Type;

export const RecallLoggedPickSchema = Schema.Struct({
  ...RecallJudgePickSchema.fields,
  outcome: RecallPickOutcomeSchema,
  /** Present exactly when `outcome` is `discarded`. */
  discardedBecause: Schema.optionalKey(RecallPickDiscardReasonSchema),
});
export type RecallLoggedPick = typeof RecallLoggedPickSchema.Type;

const logBase = {
  v: Schema.Literal(1),
  at: Schema.String,
  requestId: Schema.String,
  generation: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  promptId: Schema.String,
  toolUseId: Schema.optionalKey(Schema.String),
};

export const RecallJudgedPickLogRecordSchema = Schema.Struct({
  ...logBase,
  type: Schema.Literal("judged"),
  nextStep: Schema.String,
  picks: Schema.Array(RecallLoggedPickSchema),
  usage: RecallJudgeUsageSchema,
});

/** `tag` is the failure's `_tag`, `message` its sentence. */
export const RecallJudgeFailedPickLogRecordSchema = Schema.Struct({
  ...logBase,
  type: Schema.Literal("judge-failed"),
  tag: Schema.String,
  message: Schema.String,
});

export const RecallPickLogRecordSchema = Schema.Union([
  RecallJudgedPickLogRecordSchema,
  RecallJudgeFailedPickLogRecordSchema,
]);
export type RecallPickLogRecord = typeof RecallPickLogRecordSchema.Type;
