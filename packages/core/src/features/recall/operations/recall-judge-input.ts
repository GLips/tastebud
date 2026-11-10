/**
 * What the recall judge is shown: the latest exchange from the session's transcript, and every
 * accepted belief of an inject kind in scope where the agent is or the files its tools touched are.
 */
import { dirname, isAbsolute, resolve } from "node:path";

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
import { resolvePlacesForDirectory } from "#core/features/place-context/index.server.ts";
import { TasteStore } from "#core/features/record-store/index.server.ts";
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

/** At most this many directories of touched files are resolved, so a run of reads across a tree stays cheap. */
const TOUCHED_DIRECTORY_LIMIT = 4;

/**
 * `context` with the places of the directories holding `touchedFiles` added, so a belief scoped to
 * where the agent is working applies though the session started elsewhere. An unknown context stays
 * unknown, and a directory that is gone or won't resolve adds nothing.
 */
const widenByTouchedFiles = Effect.fn("recall.widenByTouchedFiles")(function* (
  context: TasteContext,
  touchedFiles: ReadonlyArray<string>,
) {
  if (context.origin === "unknown") return context;
  const { config } = yield* TasteStore;
  const { cwd } = context;
  const directories = [
    ...new Set(
      touchedFiles.flatMap((path) => {
        if (isAbsolute(path)) return [dirname(path)];
        return cwd === undefined ? [] : [dirname(resolve(cwd, path))];
      }),
    ),
  ].slice(0, TOUCHED_DIRECTORY_LIMIT);
  const resolved = yield* Effect.forEach(
    directories,
    (directory) =>
      resolvePlacesForDirectory(config, directory).pipe(
        Effect.catchTag("PlaceResolutionFailed", () => Effect.succeed([])),
      ),
    { concurrency: "unbounded" },
  );
  const added = [...new Set(resolved.flat())].filter((place) => !context.places.includes(place));
  const widened: TasteContext = added.length === 0 ? context : { ...context, places: [...context.places, ...added] };
  return widened;
});

/**
 * The window from the transcript at `transcript` (none: an empty exchange), with `prompt` as the
 * owner's latest message when given: a prompt just sent is not in the transcript yet. `context`
 * comes back widened by the files the window's tool calls touched.
 */
export const readRecallJudgeMoment = Effect.fn("recall.readRecallJudgeMoment")(function* (input: {
  readonly transcript: string | undefined;
  readonly context: TasteContext;
  readonly prompt: string | undefined;
}) {
  const lines = input.transcript === undefined ? [] : yield* readClaudeCodeTranscriptTail(input.transcript);
  const read = readClaudeCodeRecallJudgeWindow(lines, input.context.cwd);
  const window: RecallJudgeWindow =
    input.prompt === undefined
      ? read.window
      : { ...read.window, user: clipRecallJudgeText(input.prompt, RECALL_JUDGE_WINDOW_LIMITS.userChars) };
  return { window, context: yield* widenByTouchedFiles(input.context, read.touchedFiles) };
});
