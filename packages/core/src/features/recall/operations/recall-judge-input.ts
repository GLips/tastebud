/**
 * What the recall judge is shown: the latest exchange from the session's transcript, and every
 * accepted belief of an inject kind in scope where the agent is.
 */
import { Effect } from "effect";

import { readClaudeCodeRecallJudgeWindow } from "#core/domains/claude-code-transcript/index.ts";
import type { DerivedKindDefinition, TasteCatalog } from "#core/domains/kind-catalog/index.ts";
import type { TasteContext } from "#core/domains/places/index.ts";
import {
  clipRecallJudgeText,
  RECALL_JUDGE_WINDOW_LIMITS,
  type RecallJudgeBelief,
  recallJudgeBeliefOf,
  type RecallJudgeWindow,
} from "#core/domains/recall-judge/index.ts";
import { derivationStateOf } from "#core/domains/record-snapshot/index.ts";
import type { ViewSource } from "#core/domains/record-views/index.ts";
import { readClaudeCodeTranscriptTail } from "#core/infrastructure/claude-code-transcripts.ts";

import { classifyRecallEligibility } from "./recall.ts";

/**
 * The kinds the judge may pick from at a context: the inject kinds, or none where the context is
 * unknown, since a session that can't tell where it is gets nothing rather than a guess.
 */
export const recallJudgeKindsAt = (
  catalog: TasteCatalog,
  context: TasteContext,
): ReadonlyArray<DerivedKindDefinition> =>
  context.origin === "unknown" ? [] : catalog.derivedKinds.filter((kind) => kind.recall === "inject");

/** Every accepted belief of `recallJudgeKindsAt` in scope at `context`, as the judge sees it. */
export const recallJudgeBeliefsAt = (view: ViewSource, context: TasteContext): Array<RecallJudgeBelief> => {
  const kinds = recallJudgeKindsAt(view.catalog, context);
  return view.snapshot.derivations
    .filter(
      (derivation) =>
        classifyRecallEligibility(view, { kinds, context, history: false }, derivation).section === "accepted",
    )
    .map((derivation) =>
      recallJudgeBeliefOf({
        id: derivation.id,
        statement: derivation.statement,
        effectiveTrigger: derivationStateOf(view.snapshot, derivation).effectiveTrigger,
      }),
    );
};

/**
 * The window from the transcript at `transcript` (none: an empty exchange), with `prompt` as the
 * owner's latest message when given: a prompt just sent is not in the transcript yet.
 */
export const readRecallJudgeWindow = Effect.fn("recall.readRecallJudgeWindow")(function* (input: {
  readonly transcript: string | undefined;
  readonly cwd: string | undefined;
  readonly prompt: string | undefined;
}) {
  const lines = input.transcript === undefined ? [] : yield* readClaudeCodeTranscriptTail(input.transcript);
  const read = readClaudeCodeRecallJudgeWindow(lines, input.cwd);
  const window: RecallJudgeWindow =
    input.prompt === undefined
      ? read
      : { ...read, user: clipRecallJudgeText(input.prompt, RECALL_JUDGE_WINDOW_LIMITS.userChars) };
  return window;
});
