/**
 * Judged recall's per-session pick logs on disk. Paths are the "/"-joined store-relative ones the
 * recall-session domain builds; lines are JSON the caller encoded.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { Effect } from "effect";

import { writeFileAtomicSync } from "./record-files.ts";
import { StoreWriteFailed } from "./store-errors.ts";

export interface RecallSessionDirectory {
  readonly sessionId: string;
  readonly mtimeMs: number;
}

/**
 * The session directories under `sessionsDir`, most recently changed first. Dot-directories (the
 * judge slots) are not sessions. None when nothing has run yet.
 */
export const listRecallSessionDirectories = (root: string, sessionsDir: string): Array<RecallSessionDirectory> => {
  const directory = join(root, sessionsDir);
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => ({ sessionId: entry.name, mtimeMs: statSync(join(directory, entry.name)).mtimeMs }))
    .toSorted((left, right) => right.mtimeMs - left.mtimeMs);
};

/**
 * A JSONL file's non-empty lines, oldest first; none when it doesn't exist. A last line still being
 * appended may be partial, so readers decode each line on its own.
 */
export const readStoreJsonLines = (root: string, relativePath: string): Array<string> => {
  const path = join(root, relativePath);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "");
};

/**
 * Appends `line` in one write, then keeps the newest `limit` lines. A trim racing another append can
 * drop that line; a log line is inspection history, so the loss is accepted.
 */
export const appendBoundedStoreJsonLine = (root: string, relativePath: string, line: string, limit: number) => {
  const path = join(root, relativePath);
  return Effect.try({
    try: () => {
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, `${line}\n`);
      const lines = readStoreJsonLines(root, relativePath);
      if (lines.length > limit) writeFileAtomicSync(path, `${lines.slice(-limit).join("\n")}\n`);
    },
    catch: (error) => new StoreWriteFailed({ path, problem: String(error) }),
  });
};
