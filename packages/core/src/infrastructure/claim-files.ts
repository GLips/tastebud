/**
 * Exclusive claim files shared by every cross-process claim in the store: a claim is a file created
 * with `wx` that holds `<pid> <token>`. Each caller decides when another holder's claim is stale.
 */
import { closeSync, openSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";

import { errorCodeOf } from "./store-errors.ts";

/** Whether `pid` is a running process. EPERM means it exists under another user. */
const isProcessAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCodeOf(error) === "EPERM";
  }
};

/** Whether the claim's holder is gone; undefined when the claim holds no readable pid. */
export const isClaimHolderDead = (content: string): boolean | undefined => {
  const pid = Number(content.split(" ")[0]);
  return Number.isInteger(pid) && pid > 0 ? !isProcessAlive(pid) : undefined;
};

/** How long ago the claim file was written; undefined once it is gone. */
export const claimFileAgeMs = (path: string): number | undefined => {
  const held = statSync(path, { throwIfNoEntry: false });
  return held === undefined ? undefined : Date.now() - held.mtimeMs;
};

const readClaimFile = (path: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (errorCodeOf(error) === "ENOENT") return undefined;
    throw error;
  }
};

/**
 * Invariant: only the holder of the exclusively created `<claim>.takeover` sidecar deletes another
 * process's claim, and only after re-reading the same stale content under it, so a claim created
 * since is never removed. A process killed inside this window leaves the sidecar; the claim then
 * stays taken until someone deletes it.
 */
const removeStaleClaim = (path: string, staleContent: string) => {
  const sidecar = `${path}.takeover`;
  let fd: number;
  try {
    fd = openSync(sidecar, "wx");
  } catch (error) {
    if (errorCodeOf(error) === "EEXIST") return;
    throw error;
  }
  try {
    if (readClaimFile(path) === staleContent) rmSync(path, { force: true });
  } finally {
    closeSync(fd);
    rmSync(sidecar, { force: true });
  }
};

/**
 * One attempt: true when this process now holds the claim under `token`. A stale claim is removed
 * but not taken in the same attempt, so the next attempt races fairly with everyone else.
 */
export const tryCreateClaimFile = (
  path: string,
  token: string,
  isStale: (path: string, content: string) => boolean,
): boolean => {
  try {
    const fd = openSync(path, "wx");
    try {
      writeSync(fd, token);
    } finally {
      closeSync(fd);
    }
    return true;
  } catch (error) {
    if (errorCodeOf(error) !== "EEXIST") throw error;
    const content = readClaimFile(path);
    if (content !== undefined && isStale(path, content)) removeStaleClaim(path, content);
    return false;
  }
};

/** Removes the claim only if it is still ours. */
export const releaseClaimFile = (path: string, token: string) => {
  if (readClaimFile(path) === token) rmSync(path, { force: true });
};
