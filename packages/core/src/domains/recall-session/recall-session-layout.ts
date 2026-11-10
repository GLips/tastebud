/**
 * Where judged recall keeps one host session's files, as "/"-joined paths relative to the store root.
 * All of it sits under `.index/`, so a reindex may delete it; only the inspection history is lost.
 */
import { Schema } from "effect";

/** Every session's directory sits under this one. */
export const RECALL_SESSIONS_DIR = ".index/recall";

/**
 * One file per running judge on the machine, at most `RECALL_JUDGE_RUN_LIMITS.concurrentJudges`.
 * The leading dot keeps it apart from session directories, which never start with one.
 */
export const RECALL_JUDGE_SLOTS_DIR = `${RECALL_SESSIONS_DIR}/.judge-slots`;

/** A host session id becomes a directory name, so only safe characters pass. Claude Code's are UUIDs. */
export const RecallSessionIdSchema = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, { message: "expected a session id of letters, digits, - and _" }),
);

export interface RecallSessionPaths {
  readonly dir: string;
  /** Bounded `RecallPickLogLine` lines. */
  readonly pickLog: string;
}

export const recallSessionPaths = (sessionId: string): RecallSessionPaths => {
  const dir = `${RECALL_SESSIONS_DIR}/${sessionId}`;
  return { dir, pickLog: `${dir}/picks.jsonl` };
};
