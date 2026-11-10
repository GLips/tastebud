/**
 * Reading judged recall's per-session files for inspection. Read-only: the hooks and the judge own
 * every write. Paths are the "/"-joined store-relative ones the recall-session domain builds.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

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
