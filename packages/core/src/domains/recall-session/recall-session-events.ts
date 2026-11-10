/**
 * The lines of a session's events file, one JSON object each, appended by the hooks and the judge.
 * Order is the file's line order. A context generation is the number of `generation-reset` lines
 * before a position; a tool call's place in its turn is the number of `tool` lines since its prompt.
 */
import { Schema } from "effect";

import { RecallJudgePickSchema, RecallJudgeUsageSchema } from "#core/domains/recall-judge/index.ts";

/** Raise it when a line's meaning changes; a reader skips lines of another version. */
export const RECALL_SESSION_EVENT_VERSION = 1;

/** A judge runs on the owner's prompt and again on every this-many-th tool call after it. */
export const RECALL_TOOL_CALLS_PER_JUDGE = 10;

const Generation = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const eventBase = {
  v: Schema.Literal(RECALL_SESSION_EVENT_VERSION),
  /** ISO 8601 with an offset, from Effect's `Clock`. */
  at: Schema.String,
};

/**
 * An owner message. Background-task notifications also fire UserPromptSubmit (their prompt starts
 * with `<task-notification>`); they are not owner messages and get no line.
 */
export const RecallPromptEventSchema = Schema.Struct({
  ...eventBase,
  type: Schema.Literal("prompt"),
  promptId: Schema.String,
});

/**
 * A finished tool call, failed ones too (Claude Code fires PostToolUseFailure for those instead of
 * PostToolUse). Recorded at most once per `toolUseId`.
 */
export const RecallToolEventSchema = Schema.Struct({
  ...eventBase,
  type: Schema.Literal("tool"),
  toolUseId: Schema.String,
  promptId: Schema.String,
});

/** The context was compacted, so beliefs delivered before it are gone from the agent's view. */
export const RecallGenerationResetEventSchema = Schema.Struct({
  ...eventBase,
  type: Schema.Literal("generation-reset"),
  source: Schema.Literal("compact"),
});

/** What started a judge: the prompt, or a tool call after it. */
const judgeTrigger = {
  promptId: Schema.String,
  toolUseId: Schema.optionalKey(Schema.String),
};

export const RecallJudgeStartedEventSchema = Schema.Struct({
  ...eventBase,
  type: Schema.Literal("judge-started"),
  requestId: Schema.String,
  generation: Generation,
  ...judgeTrigger,
});

/**
 * The judge's answer, waiting for the next sync hook to drain it. `generation` is the one the judge
 * started in; a drain in a later generation logs its picks as stale and delivers none.
 */
export const RecallJudgeResultEventSchema = Schema.Struct({
  ...eventBase,
  type: Schema.Literal("judge-result"),
  requestId: Schema.String,
  generation: Generation,
  ...judgeTrigger,
  nextStep: Schema.String,
  picks: Schema.Array(RecallJudgePickSchema),
  usage: RecallJudgeUsageSchema,
});

/** Audit only: the belief claim files, not these lines, decide what was already sent. */
export const RecallDeliveredEventSchema = Schema.Struct({
  ...eventBase,
  type: Schema.Literal("delivered"),
  generation: Generation,
  ids: Schema.Array(Schema.String),
});

export const RecallSessionEventSchema = Schema.Union([
  RecallPromptEventSchema,
  RecallToolEventSchema,
  RecallGenerationResetEventSchema,
  RecallJudgeStartedEventSchema,
  RecallJudgeResultEventSchema,
  RecallDeliveredEventSchema,
]);
export type RecallSessionEvent = typeof RecallSessionEventSchema.Type;
