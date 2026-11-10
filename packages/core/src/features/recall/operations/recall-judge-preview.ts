/**
 * `hook-preview`: runs the recall judge once on an exchange and shows what it picked, without any
 * session's state: the pick log is neither read nor written, so every in-scope belief is shown to the judge.
 */
import { Effect, Schema } from "effect";

import { TasteContextSchema } from "#core/domains/places/index.ts";
import {
  RecallJudgeBeliefSchema,
  RecallJudgePickSchema,
  RecallJudgeUsageSchema,
  RecallJudgeWindowSchema,
} from "#core/domains/recall-judge/index.ts";
import { selectRecallJudgePicks } from "#core/domains/recall-session/index.ts";
import type { TasteCaller } from "#core/domains/taste-caller/index.ts";
import { resolveOperationContext } from "#core/features/place-context/index.server.ts";
import { judgeRecallWindow } from "#core/features/recall-judging/index.server.ts";
import { TasteStore } from "#core/features/record-store/index.server.ts";
import { OptionalTrimmedText, OptionalTrimmedTextList } from "#core/shared/input-text.ts";

import { readRecallJudgeMoment, recallJudgeBeliefsAt } from "./recall-judge-input.ts";

export const RecallJudgePreviewInput = Schema.Struct({
  transcript: OptionalTrimmedText.annotate({
    description: "A Claude Code transcript (.jsonl); the judge reads its latest exchange and tool calls",
  }),
  prompt: OptionalTrimmedText.annotate({
    description: "The owner's message the judge reads, as if just sent; default the transcript's latest",
  }),
  in: OptionalTrimmedText.annotate({ description: "Preview as if in this directory" }),
  at: OptionalTrimmedTextList.annotate({ description: "Preview as if at these places" }),
});
export type RecallJudgePreviewInput = typeof RecallJudgePreviewInput.Type;

/** What a live session would do with the pick: send it with the next tool result or prompt, or hold it back. */
const PreviewPickSchema = Schema.Struct({
  ...RecallJudgePickSchema.fields,
  statement: Schema.String,
  outcome: Schema.Literals(["would-deliver", "below-threshold", "output-budget"]),
});

export const RecallJudgePreviewSchema = Schema.Struct({
  /** Where the session is, widened by the places of files the window's tool calls touched. */
  context: TasteContextSchema,
  window: RecallJudgeWindowSchema,
  /** What the judge was shown. */
  beliefs: Schema.Array(RecallJudgeBeliefSchema),
  /** Absent when there was nothing to judge, so no model ran. */
  judged: Schema.optionalKey(
    Schema.Struct({
      nextStep: Schema.String,
      picks: Schema.Array(PreviewPickSchema),
      usage: RecallJudgeUsageSchema,
    }),
  ),
});
export type RecallJudgePreview = typeof RecallJudgePreviewSchema.Type;

export const previewRecallJudge = Effect.fn("recall.previewRecallJudge")(function* (
  input: RecallJudgePreviewInput,
  caller: TasteCaller,
) {
  const store = yield* TasteStore;
  const { window, context } = yield* readRecallJudgeMoment({
    transcript: input.transcript,
    context: yield* resolveOperationContext(input, caller),
    prompt: input.prompt,
  });
  const snapshot = yield* store.snapshot;
  const beliefs = recallJudgeBeliefsAt({ snapshot, catalog: store.config.catalog }, context);
  const base = { context, window, beliefs };
  if (beliefs.length === 0) return base satisfies RecallJudgePreview;
  const result = yield* judgeRecallWindow({ window, beliefs });
  const preview: RecallJudgePreview = {
    ...base,
    judged: {
      nextStep: result.nextStep,
      usage: result.usage,
      picks: selectRecallJudgePicks(result.picks, beliefs).picks.map(({ id, confidence, reason, statement, fate }) => ({
        id,
        confidence,
        reason,
        statement,
        outcome: fate === "sent" ? "would-deliver" : fate,
      })),
    },
  };
  return preview;
});
