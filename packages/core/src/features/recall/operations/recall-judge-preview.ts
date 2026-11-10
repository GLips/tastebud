/**
 * `hook-preview`: runs the recall judge once on an exchange and shows what it picked, without any
 * session's state. No events, claims or pick log are read or written, so nothing counts as delivered
 * and every in-scope belief is shown to the judge.
 */
import { Effect, Schema } from "effect";

import { readClaudeCodeRecallJudgeWindow } from "#core/domains/claude-code-transcript/index.ts";
import { type TasteContext, TasteContextSchema } from "#core/domains/places/index.ts";
import {
  RECALL_JUDGE_PICK_THRESHOLD,
  type RecallJudgeBelief,
  RecallJudgeBeliefSchema,
  recallJudgeBeliefOfDerivation,
  RecallJudgePickSchema,
  RECALL_JUDGE_WINDOW_LIMITS,
  RecallJudgeUsageSchema,
  type RecallJudgeWindow,
  RecallJudgeWindowSchema,
} from "#core/domains/recall-judge/index.ts";
import type { ViewSource } from "#core/domains/record-views/index.ts";
import type { TasteCaller } from "#core/domains/taste-caller/index.ts";
import { resolveOperationContext } from "#core/features/place-context/index.server.ts";
import { TasteStore } from "#core/features/record-store/index.server.ts";
import { readClaudeCodeTranscriptFile } from "#core/infrastructure/claude-code-transcripts.ts";
import { OptionalTrimmedText, OptionalTrimmedTextList } from "#core/shared/input-text.ts";

import { runRecallJudge } from "./recall-judge-runner.ts";
import { classifyRecallEligibility } from "./recall.ts";

/**
 * Every accepted inject-kind belief in scope at `context`, as the judge sees it. None at an unknown
 * context: a hook that can't tell where it is says nothing rather than guess.
 */
export const recallJudgeBeliefsAt = (view: ViewSource, context: TasteContext): Array<RecallJudgeBelief> => {
  if (context.origin === "unknown") return [];
  const kinds = view.catalog.derivedKinds.filter((kind) => kind.recall === "inject");
  return view.snapshot.derivations
    .filter(
      (derivation) =>
        classifyRecallEligibility(view, { kinds, context, history: false }, derivation).section === "accepted",
    )
    .map(recallJudgeBeliefOfDerivation);
};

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

/** A pick at or above the threshold would be delivered at the next hook; the rest are held back. */
const PreviewPickSchema = Schema.Struct({
  ...RecallJudgePickSchema.fields,
  statement: Schema.String,
  outcome: Schema.Literals(["would-deliver", "below-threshold"]),
});

export const RecallJudgePreviewSchema = Schema.Struct({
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

/** A typed prompt longer than the judge reads keeps its end, where the ask usually is. */
const clipPrompt = (prompt: string) => prompt.slice(-RECALL_JUDGE_WINDOW_LIMITS.userChars);

export const previewRecallJudge = Effect.fn("recall.previewRecallJudge")(function* (
  input: RecallJudgePreviewInput,
  caller: TasteCaller,
) {
  const store = yield* TasteStore;
  const context = yield* resolveOperationContext(input, caller);
  const lines = input.transcript === undefined ? [] : yield* readClaudeCodeTranscriptFile(input.transcript);
  const read = readClaudeCodeRecallJudgeWindow(lines, context.cwd);
  const window: RecallJudgeWindow = input.prompt === undefined ? read : { ...read, user: clipPrompt(input.prompt) };
  const snapshot = yield* store.snapshot;
  const beliefs = recallJudgeBeliefsAt({ snapshot, catalog: store.config.catalog }, context);
  const base = { context, window, beliefs };
  if (beliefs.length === 0) return base satisfies RecallJudgePreview;
  const result = yield* runRecallJudge({ window, beliefs });
  const statements = new Map(beliefs.map((belief) => [belief.id, belief.statement]));
  const preview: RecallJudgePreview = {
    ...base,
    judged: {
      nextStep: result.nextStep,
      usage: result.usage,
      picks: result.picks.map(({ id, confidence, reason }) => ({
        id,
        confidence,
        reason,
        statement: statements.get(id) ?? "",
        outcome: confidence >= RECALL_JUDGE_PICK_THRESHOLD ? "would-deliver" : "below-threshold",
      })),
    },
  };
  return preview;
});
