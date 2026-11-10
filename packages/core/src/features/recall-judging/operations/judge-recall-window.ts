import { join } from "node:path";

import { Context, Effect, Schema } from "effect";

import {
  RECALL_JUDGE_RUN_LIMITS,
  type RecallJudgeInput,
  type RecallJudgePick,
  type RecallJudgeResult,
} from "#core/domains/recall-judge/index.ts";
import { RECALL_JUDGE_SLOTS_DIR } from "#core/domains/recall-session/index.ts";
import { TasteStoreRoot } from "#core/features/record-store/index.server.ts";
import { runHeadlessClaude } from "#core/infrastructure/headless-claude.ts";

import {
  RECALL_JUDGE_ANSWER_JSON_SCHEMA,
  RECALL_JUDGE_SYSTEM_PROMPT,
  renderRecallJudgePrompt,
} from "./recall-judge-prompt.ts";

/** How the judge process is started. Only tests change it, to run a fake `claude` with a short deadline. */
export const RecallJudgeRunSettings = Context.Reference<{
  readonly commandLine: ReadonlyArray<string>;
  readonly deadlineMs: number;
}>("@tastebud/RecallJudgeRunSettings", {
  defaultValue: () => ({ commandLine: ["claude"], deadlineMs: RECALL_JUDGE_RUN_LIMITS.deadlineMs }),
});

const RecallJudgeAnswerSchema = Schema.Struct({
  next_step: Schema.String,
  picks: Schema.Array(Schema.Struct({ id: Schema.String, reason: Schema.String, confidence: Schema.Finite })),
});

/**
 * Picks naming a belief outside the input are dropped, as is a repeat of an id. Confidence is clamped
 * because a schema-constrained answer may still stray past 0..1.
 */
const keptPicks = (input: RecallJudgeInput, picks: typeof RecallJudgeAnswerSchema.Type.picks) => {
  const offered = new Set(input.beliefs.map((belief) => belief.id));
  const kept = new Map<string, RecallJudgePick>();
  for (const pick of picks)
    if (offered.has(pick.id) && !kept.has(pick.id))
      kept.set(pick.id, { id: pick.id, reason: pick.reason, confidence: Math.min(1, Math.max(0, pick.confidence)) });
  return [...kept.values()];
};

/**
 * One Sonnet judgement over the window and beliefs. Every pick comes back, below the threshold too;
 * `recallJudgePicksToDeliver` applies it. Writes no session state. With no beliefs offered it answers
 * without running the model.
 */
export const judgeRecallWindow = Effect.fn("recall-judging.judgeRecallWindow")(function* (input: RecallJudgeInput) {
  if (input.beliefs.length === 0)
    return {
      nextStep: "",
      picks: [],
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, durationMs: 0 },
    } satisfies RecallJudgeResult;
  const { root } = yield* TasteStoreRoot;
  const settings = yield* RecallJudgeRunSettings;
  const { answer, usage } = yield* runHeadlessClaude(
    {
      commandLine: settings.commandLine,
      model: "sonnet",
      effort: "low",
      systemPrompt: RECALL_JUDGE_SYSTEM_PROMPT,
      prompt: renderRecallJudgePrompt(input),
      jsonSchema: RECALL_JUDGE_ANSWER_JSON_SCHEMA,
      deadlineMs: settings.deadlineMs,
      slots: { dir: join(root, RECALL_JUDGE_SLOTS_DIR), limit: RECALL_JUDGE_RUN_LIMITS.concurrentJudges },
    },
    RecallJudgeAnswerSchema,
  );
  return { nextStep: answer.next_step, picks: keptPicks(input, answer.picks), usage } satisfies RecallJudgeResult;
});
