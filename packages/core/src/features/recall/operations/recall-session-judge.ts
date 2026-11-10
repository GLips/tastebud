/**
 * `hook-judge` and `hook-delivery`: judged recall for one live host session. A session's harness runs
 * `hook-judge` in the background after the owner's prompt and after every so many tool calls, and
 * hands the agent what it prints with the next tool result or prompt; then it reports what became of
 * those picks through `hook-delivery`. Timing and the once-per-context memory are the harness's; the
 * judgement, the block's text and the pick log are core's.
 */
import { Effect, Option, Schema } from "effect";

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
  selectRecallJudgePicks,
} from "#core/domains/recall-session/index.ts";
import type { TasteCaller } from "#core/domains/taste-caller/index.ts";
import { resolveOperationContext } from "#core/features/place-context/index.server.ts";
import { judgeRecallWindow } from "#core/features/recall-judging/index.server.ts";
import { TasteStore } from "#core/features/record-store/index.server.ts";
import { locateClaudeCodeTranscript } from "#core/infrastructure/claude-code-transcripts.ts";
import { appendBoundedStoreJsonLine } from "#core/infrastructure/recall-pick-log-files.ts";
import { stampNewRecord } from "#core/infrastructure/record-ids.ts";
import { OptionalTrimmedText, OptionalTrimmedTextList } from "#core/shared/input-text.ts";

import { readRecallJudgeMoment, recallJudgeBeliefsAt, recallJudgeKindsAt } from "./recall-judge-input.ts";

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
  const sessionContext = yield* resolveOperationContext(input, caller);
  const nothing: RecallSessionJudgeResult = { requestId, picks: [] };
  // No transcript is read where no belief could apply: an unknown place, or a store with no inject kind.
  if (recallJudgeKindsAt(store.config.catalog, sessionContext).length === 0) return nothing;
  const { window, context } = yield* readRecallJudgeMoment({
    transcript: Option.getOrUndefined(yield* transcriptOf(input)),
    context: sessionContext,
    prompt: input.prompt,
  });
  const excluded = new Set(input.exclude ?? []);
  const snapshot = yield* store.snapshot;
  const beliefs = recallJudgeBeliefsAt({ snapshot, catalog: store.config.catalog }, context).filter(
    (belief) => !excluded.has(belief.id),
  );
  // No model runs and nothing is logged where there is nothing to judge, which is most places.
  if (beliefs.length === 0) return nothing;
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
  const selection = selectRecallJudgePicks(result.picks, beliefs);
  const loggedPicks = selection.picks.map(({ id, confidence, reason, fate }): RecallLoggedPick =>
    fate === "sent"
      ? { id, confidence, reason, outcome: "waiting" }
      : { id, confidence, reason, outcome: "discarded", discardedBecause: fate },
  );
  const sent = selection.sent.map(({ id, statement, confidence, reason }) => ({ id, statement, confidence, reason }));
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
