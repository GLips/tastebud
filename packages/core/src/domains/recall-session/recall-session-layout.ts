/**
 * Where judged recall keeps one host session's state, as "/"-joined paths relative to the store root.
 * All of it sits under `.index/`, so a reindex may delete it; a session then starts over at
 * generation 0 and may repeat a belief once.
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
  /** Append-only `RecallSessionEvent` lines, one write per line. */
  readonly events: string;
  /** Created exclusively by the hook that starts a judge; holds a `RecallJudgeClaim`. */
  readonly judgeClaim: string;
  /** Bounded `RecallPickLogRecord` lines. */
  readonly pickLog: string;
  /** Holds one empty file per belief delivered in that generation. */
  readonly beliefClaimsDir: (generation: number) => string;
  /**
   * Created exclusively before a belief is printed: whoever creates it delivers it, so parallel
   * drains never send one twice.
   */
  readonly beliefClaim: (generation: number, beliefId: string) => string;
}

export const recallSessionPaths = (sessionId: string): RecallSessionPaths => {
  const dir = `${RECALL_SESSIONS_DIR}/${sessionId}`;
  const beliefClaimsDir = (generation: number) => `${dir}/claims/${generation}`;
  return {
    dir,
    events: `${dir}/events.jsonl`,
    judgeClaim: `${dir}/judge.claim`,
    pickLog: `${dir}/picks.jsonl`,
    beliefClaimsDir,
    beliefClaim: (generation, beliefId) => `${beliefClaimsDir(generation)}/${encodeURIComponent(beliefId)}`,
  };
};

/**
 * The judge claim's contents. A claim past the judge's deadline belongs to a judge that died and may
 * be taken over; otherwise a trigger that finds it is skipped, not queued.
 */
export const RecallJudgeClaimSchema = Schema.Struct({
  requestId: Schema.String,
  pid: Schema.Int,
  startedAtMs: Schema.Int,
});
export type RecallJudgeClaim = typeof RecallJudgeClaimSchema.Type;
