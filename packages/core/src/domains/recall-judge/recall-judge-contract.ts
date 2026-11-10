/**
 * What the recall judge reads and returns. The judge is a background model call that sees the latest
 * exchange and every in-scope inject-kind belief, and names the beliefs the agent needs before its next
 * step. Prompt v3 and its limits come from the judge eval (`~/tmp/tb-judge-eval`).
 */
import { Schema } from "effect";

/** A pick counts when its confidence is at least this; lower picks are logged as discarded. */
export const RECALL_JUDGE_PICK_THRESHOLD = 0.35;

/** How much of the exchange the judge sees. Clipping keeps both ends of a long text. */
export const RECALL_JUDGE_WINDOW_LIMITS = {
  /** Characters of the owner's latest message. */
  userChars: 2000,
  /** Characters of the agent's latest visible text. */
  assistantChars: 2000,
  /** The most recent tool calls, oldest first. */
  toolCalls: 12,
  /** Characters of one tool call's summary, the tool name not counted. */
  toolCallSummaryChars: 160,
} as const;

/**
 * The judge runs detached from the hook that started it. A judge claim older than the deadline is
 * abandoned and may be taken again; the cap counts judges across every session on the machine.
 */
export const RECALL_JUDGE_RUN_LIMITS = {
  deadlineMs: 30_000,
  concurrentJudges: 3,
} as const;

/** One tool call as the judge sees it: name, then description and command start. Never its result. */
export const RecallJudgeToolCallSchema = Schema.Struct({
  tool: Schema.String,
  summary: Schema.String.check(Schema.isMaxLength(RECALL_JUDGE_WINDOW_LIMITS.toolCallSummaryChars)),
});
export type RecallJudgeToolCall = typeof RecallJudgeToolCallSchema.Type;

/** The exchange, already clipped. An empty string means there was none (a session's first prompt). */
export const RecallJudgeWindowSchema = Schema.Struct({
  user: Schema.String.check(Schema.isMaxLength(RECALL_JUDGE_WINDOW_LIMITS.userChars)),
  assistant: Schema.String.check(Schema.isMaxLength(RECALL_JUDGE_WINDOW_LIMITS.assistantChars)),
  toolCalls: Schema.Array(RecallJudgeToolCallSchema).check(Schema.isMaxLength(RECALL_JUDGE_WINDOW_LIMITS.toolCalls)),
});
export type RecallJudgeWindow = typeof RecallJudgeWindowSchema.Type;

/** A belief as the judge sees it. Without a trigger the judge reads the statement alone. */
export const RecallJudgeBeliefSchema = Schema.Struct({
  id: Schema.String,
  statement: Schema.String,
  trigger: Schema.optionalKey(Schema.String),
});
export type RecallJudgeBelief = typeof RecallJudgeBeliefSchema.Type;

/** Beliefs already delivered in this context generation are left out before this is built. */
export const RecallJudgeInputSchema = Schema.Struct({
  window: RecallJudgeWindowSchema,
  beliefs: Schema.Array(RecallJudgeBeliefSchema),
});
export type RecallJudgeInput = typeof RecallJudgeInputSchema.Type;

/** `id` is always one of the input's belief ids; the judge's other ids are dropped when decoding. */
export const RecallJudgePickSchema = Schema.Struct({
  id: Schema.String,
  confidence: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  reason: Schema.String,
});
export type RecallJudgePick = typeof RecallJudgePickSchema.Type;

export const RecallJudgeUsageSchema = Schema.Struct({
  inputTokens: Schema.Int,
  outputTokens: Schema.Int,
  /** List-price equivalent; on a subscription nothing is billed. */
  costUsd: Schema.Finite,
  durationMs: Schema.Int,
});
export type RecallJudgeUsage = typeof RecallJudgeUsageSchema.Type;

/** Every pick the judge made, below the threshold too, so the log can show what was held back. */
export const RecallJudgeResultSchema = Schema.Struct({
  /** The judge's one-sentence read of what the agent is about to do. */
  nextStep: Schema.String,
  picks: Schema.Array(RecallJudgePickSchema),
  usage: RecallJudgeUsageSchema,
});
export type RecallJudgeResult = typeof RecallJudgeResultSchema.Type;
