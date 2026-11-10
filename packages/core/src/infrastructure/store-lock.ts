/**
 * Cross-process store locks, each a `wx`-created file under `.index/`: `decide.lock` for decision
 * writes, `config.lock` for config writes.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { Effect } from "effect";

import { claimFileAgeMs, isClaimHolderDead, releaseClaimFile, tryCreateClaimFile } from "./claim-files.ts";
import { indexDirOf } from "./record-files.ts";
import { StoreLockTimeout, StoreWriteFailed } from "./store-errors.ts";

const LOCK_WAIT_MS = 5_000;

/**
 * A held lock is stale only when its holder's pid is dead. A lock with no readable pid (a holder
 * that crashed between create and write) is stale once it is older than the wait.
 */
const isStaleLock = (path: string, content: string) =>
  isClaimHolderDead(content) ?? (claimFileAgeMs(path) ?? 0) > LOCK_WAIT_MS;

/** What a lock serialises: decisions (the state recheck and the write) or config writes (compare and rename). */
export type StoreLockName = "decide" | "config";

/**
 * Runs `use` holding `.index/<name>.lock`, so its recheck and its write are atomic across processes:
 * two accepts superseding the same target can't both land, and two config writes from the same text
 * can't both succeed. The lock file holds `<pid> <token>`, so only a dead holder's lock is taken over
 * and release never removes another process's lock.
 */
export const withStoreLock = <A, E, R>(
  root: string,
  name: StoreLockName,
  use: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | StoreLockTimeout | StoreWriteFailed, R> => {
  const lockPath = join(indexDirOf(root), `${name}.lock`);
  const token = `${process.pid} ${randomUUID()}\n`;
  const attempt = Effect.try({
    try: () => {
      mkdirSync(indexDirOf(root), { recursive: true });
      return tryCreateClaimFile(lockPath, token, isStaleLock);
    },
    catch: (error) => new StoreWriteFailed({ path: lockPath, problem: String(error) }),
  });
  const acquire = Effect.gen(function* () {
    const deadline = Date.now() + LOCK_WAIT_MS;
    while (!(yield* attempt)) {
      if (Date.now() > deadline) return yield* new StoreLockTimeout({ lockPath, name });
      yield* Effect.sleep("20 millis");
    }
  });
  return Effect.acquireUseRelease(
    acquire,
    () => use,
    () => Effect.sync(() => releaseClaimFile(lockPath, token)),
  );
};
