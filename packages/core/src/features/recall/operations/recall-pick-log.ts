/**
 * `hook-log`: what the recall judge picked in recent sessions, and what became of each pick. Reads
 * the pick logs only; it never runs the judge.
 */
import { Effect, Option, Schema } from "effect";

import {
  RECALL_SESSIONS_DIR,
  RecallPickLogLineSchema,
  RecallPickLogRecordSchema,
  RecallSessionIdSchema,
  recallSessionPaths,
  resolveRecallPickLog,
} from "#core/domains/recall-session/index.ts";
import { derivationById } from "#core/domains/record-snapshot/index.ts";
import { TasteStore } from "#core/features/record-store/index.server.ts";
import { listRecallSessionDirectories, readStoreJsonLines } from "#core/infrastructure/recall-pick-log-files.ts";

/** Records shown when the caller names no limit. */
const DEFAULT_RECALL_PICK_LOG_ENTRIES = 20;

export const RecallPickLogInput = Schema.Struct({
  session: Schema.optionalKey(RecallSessionIdSchema).annotate({
    description: "One host session's log; default every session, most recent first",
  }),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))).annotate({
    description: `How many records, newest first; default ${DEFAULT_RECALL_PICK_LOG_ENTRIES}`,
  }),
});
export type RecallPickLogInput = typeof RecallPickLogInput.Type;

const RecallPickLogEntrySchema = Schema.Struct({ sessionId: Schema.String, record: RecallPickLogRecordSchema });
export type RecallPickLogEntry = typeof RecallPickLogEntrySchema.Type;

export const RecallPickLogResultSchema = Schema.Struct({
  entries: Schema.Array(RecallPickLogEntrySchema),
  /** Statements of the picked beliefs that still exist, by id; the log itself keeps ids only. */
  statements: Schema.Record(Schema.String, Schema.String),
  /** Lines that didn't decode: another version, or one still being appended. */
  unreadLines: Schema.Int,
});
export type RecallPickLogResult = typeof RecallPickLogResultSchema.Type;

const decodePickLogLine = Schema.decodeUnknownOption(Schema.fromJsonString(RecallPickLogLineSchema));

export const readRecallPickLog = Effect.fn("recall.readRecallPickLog")(function* (input: RecallPickLogInput) {
  const store = yield* TasteStore;
  const sessions =
    input.session === undefined
      ? listRecallSessionDirectories(store.root, RECALL_SESSIONS_DIR).map((directory) => directory.sessionId)
      : [input.session];
  const logs = sessions.map((sessionId) => {
    const decoded = readStoreJsonLines(store.root, recallSessionPaths(sessionId).pickLog).map((line) =>
      decodePickLogLine(line),
    );
    return { sessionId, decoded, lines: decoded.flatMap((line) => (Option.isSome(line) ? [line.value] : [])) };
  });
  const entries = logs.flatMap(({ sessionId, lines }) =>
    resolveRecallPickLog(lines).map((record) => ({ sessionId, record })),
  );
  const unreadLines = logs.reduce((sum, log) => sum + log.decoded.length - log.lines.length, 0);
  // ISO timestamps with the same offset sort as text; across offsets the order is close enough to read.
  const newest = entries
    .toSorted((left, right) => right.record.at.localeCompare(left.record.at))
    .slice(0, input.limit ?? DEFAULT_RECALL_PICK_LOG_ENTRIES);
  const snapshot = yield* store.snapshot;
  const pickedIds = new Set(
    newest.flatMap(({ record }) => (record.type === "judged" ? record.picks.map((pick) => pick.id) : [])),
  );
  const statements = Object.fromEntries(
    [...pickedIds].flatMap((id) => {
      const derivation = derivationById(snapshot, id);
      return derivation === undefined ? [] : [[id, derivation.statement]];
    }),
  );
  const result: RecallPickLogResult = { entries: newest, statements, unreadLines };
  return result;
});
