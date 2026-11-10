/**
 * `hook-judge` and `hook-delivery`: judged recall for one live host session. A session's harness runs
 * `hook-judge` in the background after the owner's prompt and after every so many tool calls, and
 * hands the agent what it prints with the next tool result or prompt; then it reports what became of
 * those picks through `hook-delivery`. Timing and the once-per-context memory are the harness's; the
 * judgement, the block's text and the pick log are core's.
 */
import { Effect, Option, Schema } from "effect";

import { recallJudgePicksToDeliver } from "#core/domains/recall-judge/index.ts";
import {
  RECALL_PICK_LOG_LIMIT,
  RecallDeliveryOutcomeSchema,
  type RecallDeliveryPickLogLine,
  type RecallJudgeTrigger,
  type RecallLoggedPick,
  type RecallPickLogLine,
  RecallPickLogLineSchema,
  RecallSessionIdSchema,
  recallSessionPaths,
  renderRecallInjection,
  selectRecallInjection,
} from "#core/domains/recall-session/index.ts";
import type { TasteCaller } from "#core/domains/taste-caller/index.ts";
import { resolveOperationContext } from "#core/features/place-context/index.server.ts";
import { judgeRecallWindow } from "#core/features/recall-judging/index.server.ts";
import { TasteStore } from "#core/features/record-store/index.server.ts";
import { locateClaudeCodeTranscript } from "#core/infrastructure/claude-code-transcripts.ts";
import { appendBoundedStoreJsonLine } from "#core/infrastructure/recall-pick-log-files.ts";
import { stampNewRecord } from "#core/infrastructure/record-ids.ts";
import { OptionalTrimmedText, OptionalTrimmedTextList } from "#core/shared/input-text.ts";

import { readRecallJudgeWindow, recallJudgeBeliefsAt } from "./recall-judge-input.ts";

export const RecallSessionJudgeInput = Schema.Struct({
  session: RecallSessionIdSchema.annotate({ description: "The Claude Code session id" }),
  in: OptionalTrimmedText.annotate({ description: "The session's working directory" }),
  prompt: OptionalTrimmedText.annotate({
    description:
      "The owner's message just sent, which the transcript may not hold yet. Given, the run is on the prompt; absent, on the tool calls since",
  }),
  exclude: OptionalTrimmedTextList.annotate({
    description: "Belief ids already sent in this context, which the judge is not shown",
  }),
  transcript: OptionalTrimmedText.annotate({
    description: "The session's transcript (.jsonl); default the session's own under Claude Code's projects",
  }),
});
export type RecallSessionJudgeInput = typeof RecallSessionJudgeInput.Type;

const SessionPickSchema = Schema.Struct({
  id: Schema.String,
  statement: Schema.String,
  confidence: Schema.Finite,
  reason: Schema.String,
});

export const RecallSessionJudgeResultSchema = Schema.Struct({
  /** Names this run to `hook-delivery`. */
  requestId: Schema.String,
  /** What to send, most confident first; empty when nothing cleared the threshold or fit. */
  picks: Schema.Array(SessionPickSchema),
  /** The block to hand the agent; absent exactly when `picks` is empty. */
  injection: Schema.optionalKey(Schema.String),
});
export type RecallSessionJudgeResult = typeof RecallSessionJudgeResultSchema.Type;

const encodePickLogLine = Schema.encodeSync(Schema.fromJsonString(RecallPickLogLineSchema));

const appendPickLogLine = (root: string, session: string, line: RecallPickLogLine) =>
  appendBoundedStoreJsonLine(root, recallSessionPaths(session).pickLog, encodePickLogLine(line), RECALL_PICK_LOG_LIMIT);

/** A session's first prompt can come before Claude Code has written its transcript: an empty exchange. */
const transcriptOf = (input: RecallSessionJudgeInput) =>
  input.transcript === undefined
    ? locateClaudeCodeTranscript(input.session).pipe(
        Effect.map(Option.some),
        Effect.catchTag("TranscriptReferenceUnresolved", () => Effect.succeedNone),
      )
    : Effect.succeed(Option.some(input.transcript));

export const judgeRecallForSession = Effect.fn("recall.judgeRecallForSession")(function* (
  input: RecallSessionJudgeInput,
  caller: TasteCaller,
) {
  const store = yield* TasteStore;
  const { id: requestId, at } = yield* stampNewRecord;
  const trigger: RecallJudgeTrigger = input.prompt === undefined ? "tool-calls" : "prompt";
  const context = yield* resolveOperationContext(input, caller);
  const excluded = new Set(input.exclude ?? []);
  const snapshot = yield* store.snapshot;
  const beliefs = recallJudgeBeliefsAt({ snapshot, catalog: store.config.catalog }, context).filter(
    (belief) => !excluded.has(belief.id),
  );
  const nothing: RecallSessionJudgeResult = { requestId, picks: [] };
  // No model runs and nothing is logged where there is nothing to judge, which is most places.
  if (beliefs.length === 0) return nothing;
  const window = yield* readRecallJudgeWindow({
    transcript: Option.getOrUndefined(yield* transcriptOf(input)),
    cwd: context.cwd,
    prompt: input.prompt,
  });
  const logBase = { v: 1, at, requestId, trigger } as const;
  const result = yield* judgeRecallWindow({ window, beliefs }).pipe(
    Effect.tapError((failure) =>
      appendPickLogLine(store.root, input.session, {
        ...logBase,
        type: "judge-failed",
        tag: failure._tag,
        message: failure.message,
      }),
    ),
  );
  const statements = new Map(beliefs.map((belief) => [belief.id, belief.statement]));
  const deliverable = recallJudgePicksToDeliver(result.picks).map(({ id, confidence, reason }) => ({
    id,
    statement: statements.get(id) ?? "",
    confidence,
    reason,
  }));
  const { sent, overBudget } = selectRecallInjection(deliverable);
  const sentIds = new Set(sent.map((pick) => pick.id));
  const overBudgetIds = new Set(overBudget.map((pick) => pick.id));
  const loggedPicks = result.picks.map(({ id, confidence, reason }): RecallLoggedPick => {
    if (sentIds.has(id)) return { id, confidence, reason, outcome: "waiting" };
    const discardedBecause = overBudgetIds.has(id) ? "output-budget" : "below-threshold";
    return { id, confidence, reason, outcome: "discarded", discardedBecause };
  });
  yield* appendPickLogLine(store.root, input.session, {
    ...logBase,
    type: "judged",
    nextStep: result.nextStep,
    picks: loggedPicks,
    usage: result.usage,
  });
  if (sent.length === 0) return nothing;
  const answer: RecallSessionJudgeResult = { requestId, picks: sent, injection: renderRecallInjection(sent) };
  return answer;
});

export const RecallDeliveryInput = Schema.Struct({
  session: RecallSessionIdSchema.annotate({ description: "The Claude Code session id" }),
  request: Schema.String.annotate({ description: "The `requestId` `hook judge` printed" }),
  outcome: RecallDeliveryOutcomeSchema.annotate({
    description: "`delivered`: handed to the agent; `stale`: the context was compacted first, so they were dropped",
  }),
});
export type RecallDeliveryInput = typeof RecallDeliveryInput.Type;

export const RecallDeliveryResultSchema = Schema.Struct({
  request: Schema.String,
  outcome: RecallDeliveryOutcomeSchema,
});
export type RecallDeliveryResult = typeof RecallDeliveryResultSchema.Type;

export const recordRecallDelivery = Effect.fn("recall.recordRecallDelivery")(function* (input: RecallDeliveryInput) {
  const store = yield* TasteStore;
  const { at } = yield* stampNewRecord;
  const line: RecallDeliveryPickLogLine = {
    v: 1,
    at,
    requestId: input.request,
    type: "delivery",
    outcome: input.outcome,
  };
  yield* appendPickLogLine(store.root, input.session, line);
  return { request: input.request, outcome: input.outcome } satisfies RecallDeliveryResult;
});
