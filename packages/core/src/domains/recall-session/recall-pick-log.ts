/**
 * The pick log: what each judge run decided and what became of it, for `hook log` and the review
 * recall inspector. `hook judge` writes one `judged` or `judge-failed` line per run; the session's
 * delivery later appends a `delivery` line saying whether the run's picks reached the agent.
 */
import { Schema } from "effect";

import { RecallJudgePickSchema, RecallJudgeUsageSchema } from "#core/domains/recall-judge/index.ts";

/** The writer drops the oldest lines past this many. */
export const RECALL_PICK_LOG_LIMIT = 500;

/**
 * `waiting`: handed to the session, which has not said it delivered them (no tool call or prompt came
 * since, or the session ended). `delivered`: sent to the agent. `stale`: the context was compacted
 * before they could be sent. `discarded`: held back, see the reason.
 */
export const RecallPickOutcomeSchema = Schema.Literals(["waiting", "delivered", "stale", "discarded"]);
export type RecallPickOutcome = typeof RecallPickOutcomeSchema.Type;

export const RecallPickDiscardReasonSchema = Schema.Literals(["below-threshold", "output-budget"]);
export type RecallPickDiscardReason = typeof RecallPickDiscardReasonSchema.Type;

export const RecallLoggedPickSchema = Schema.Struct({
  ...RecallJudgePickSchema.fields,
  outcome: RecallPickOutcomeSchema,
  /** Present exactly when `outcome` is `discarded`. */
  discardedBecause: Schema.optionalKey(RecallPickDiscardReasonSchema),
});
export type RecallLoggedPick = typeof RecallLoggedPickSchema.Type;

/** What started the run: the owner's prompt, or the tool calls the agent made after it. */
export const RecallJudgeTriggerSchema = Schema.Literals(["prompt", "tool-calls"]);
export type RecallJudgeTrigger = typeof RecallJudgeTriggerSchema.Type;

const logBase = {
  v: Schema.Literal(1),
  at: Schema.String,
  requestId: Schema.String,
};

export const RecallJudgedPickLogRecordSchema = Schema.Struct({
  ...logBase,
  type: Schema.Literal("judged"),
  trigger: RecallJudgeTriggerSchema,
  nextStep: Schema.String,
  picks: Schema.Array(RecallLoggedPickSchema),
  usage: RecallJudgeUsageSchema,
});
export type RecallJudgedPickLogRecord = typeof RecallJudgedPickLogRecordSchema.Type;

/** `tag` is the failure's `_tag`, `message` its sentence. */
export const RecallJudgeFailedPickLogRecordSchema = Schema.Struct({
  ...logBase,
  type: Schema.Literal("judge-failed"),
  trigger: RecallJudgeTriggerSchema,
  tag: Schema.String,
  message: Schema.String,
});

/** One judge run as inspection shows it, its `waiting` picks resolved by any delivery line. */
export const RecallPickLogRecordSchema = Schema.Union([
  RecallJudgedPickLogRecordSchema,
  RecallJudgeFailedPickLogRecordSchema,
]);
export type RecallPickLogRecord = typeof RecallPickLogRecordSchema.Type;

export const RecallDeliveryOutcomeSchema = Schema.Literals(["delivered", "stale"]);
export type RecallDeliveryOutcome = typeof RecallDeliveryOutcomeSchema.Type;

/** What became of one run's waiting picks, all together: a session delivers a run's picks at once. */
export const RecallDeliveryPickLogLineSchema = Schema.Struct({
  ...logBase,
  type: Schema.Literal("delivery"),
  outcome: RecallDeliveryOutcomeSchema,
});
export type RecallDeliveryPickLogLine = typeof RecallDeliveryPickLogLineSchema.Type;

/** A line of the file as written. */
export const RecallPickLogLineSchema = Schema.Union([RecallPickLogRecordSchema, RecallDeliveryPickLogLineSchema]);
export type RecallPickLogLine = typeof RecallPickLogLineSchema.Type;

/** The runs in `lines`, in file order, each run's waiting picks taking its last delivery's outcome. */
export const resolveRecallPickLog = (lines: ReadonlyArray<RecallPickLogLine>): Array<RecallPickLogRecord> => {
  const deliveries = new Map(
    lines.flatMap((line) => (line.type === "delivery" ? [[line.requestId, line.outcome] as const] : [])),
  );
  return lines.flatMap((line): Array<RecallPickLogRecord> => {
    if (line.type === "delivery") return [];
    const outcome = deliveries.get(line.requestId);
    if (line.type === "judge-failed" || outcome === undefined) return [line];
    return [{ ...line, picks: line.picks.map((pick) => (pick.outcome === "waiting" ? { ...pick, outcome } : pick)) }];
  });
};
