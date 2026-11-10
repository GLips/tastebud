/** Inspecting judged recall: `hook preview` reads a transcript without touching session state, `hook log` reads the pick log. */
import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { RecallJudgePreviewSchema, RecallPickLogResultSchema } from "@tastebud/core/recall";
import { recallSessionPaths } from "@tastebud/core/recall-session";
import { Schema } from "effect";

import { assistantSays, ownerTurn, toolCall, writeTranscript } from "./claude-code-transcript.ts";
import {
  callerFor,
  captureOwnerWords,
  makeTemporaryDirectory,
  makeTestStore,
  runOperation,
  runTastebud,
} from "./support.ts";

const writeStoreFile = (root: string, relativePath: string, text: string) => {
  const path = join(root, relativePath);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

/** Every file under `directory` with its contents, so a before/after compare catches any write. */
const filesUnder = (directory: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [path, readFileSync(path, "utf8")];
      }),
  );

test("hook preview reads the latest exchange from a transcript and leaves session state alone", async () => {
  const store = await makeTestStore();
  const cwd = makeTemporaryDirectory("preview-cwd");
  writeStoreFile(store, recallSessionPaths("0d7d6d34-preview").pickLog, '{"v":1,"type":"delivery"}\n');
  const before = filesUnder(join(store, ".index/recall"));
  const transcript = writeTranscript(makeTemporaryDirectory("preview-session"), [
    ownerTurn("earlier ask"),
    assistantSays("Earlier answer."),
    ownerTurn("rename the export helpers"),
    ...toolCall("Bash", { description: "List helpers", command: "ls src/helpers" }, "a.ts"),
    assistantSays("Renaming them now."),
  ]);

  const { stdout, exitCode } = await runTastebud(store, cwd, ["hook", "preview", "--transcript", transcript, "--json"]);
  expect(exitCode).toBe(0);
  const preview = Schema.decodeUnknownSync(Schema.fromJsonString(RecallJudgePreviewSchema))(stdout);
  expect(preview.window).toEqual({
    user: "rename the export helpers",
    assistant: "Renaming them now.",
    toolCalls: [{ tool: "Bash", summary: "List helpers — ls src/helpers" }],
  });
  // Nothing applies in an unknown directory, so no model ran.
  expect([preview.beliefs, preview.judged]).toEqual([[], undefined]);
  expect(filesUnder(join(store, ".index/recall"))).toEqual(before);
});

test("hook log decodes both record types across sessions, newest first, a delivery resolving its run's waiting picks", async () => {
  const store = await makeTestStore();
  const caller = await callerFor(store, { cwd: makeTemporaryDirectory("log-cwd") });
  const source = await captureOwnerWords(store, caller, "Name exports for what they do.");
  const { derivation } = await runOperation(
    store,
    "propose",
    { kind: "belief", statement: "Exports are named for what they do", supports: [source] },
    caller,
  );
  const base = { v: 1, trigger: "prompt" };
  const judged = {
    ...base,
    at: "2026-11-09T10:00:05Z",
    requestId: "r1",
    type: "judged",
    nextStep: "Rename the helpers.",
    picks: [
      { id: derivation.id, confidence: 0.8, reason: "It renames exports.", outcome: "waiting" },
      { id: "gone", confidence: 0.2, reason: "Weak.", outcome: "discarded", discardedBecause: "below-threshold" },
    ],
    usage: { inputTokens: 900, outputTokens: 60, costUsd: 0.004, durationMs: 4200 },
  };
  const failed = {
    ...base,
    at: "2026-11-09T10:01:00Z",
    requestId: "r2",
    trigger: "tool-calls",
    type: "judge-failed",
    tag: "HeadlessClaudeTimedOut",
    message: "The headless claude run gave no answer within 30 seconds.",
  };
  const delivered = { v: 1, at: "2026-11-09T10:00:20Z", requestId: "r1", type: "delivery", outcome: "delivered" };
  writeStoreFile(
    store,
    recallSessionPaths("session-a").pickLog,
    `${JSON.stringify(judged)}\n{"v":2}\n${JSON.stringify(delivered)}\n`,
  );
  writeStoreFile(store, recallSessionPaths("session-b").pickLog, `${JSON.stringify(failed)}\n`);

  const { stdout, exitCode } = await runTastebud(store, store, ["hook", "log", "--json"]);
  expect(exitCode).toBe(0);
  const log = Schema.decodeUnknownSync(Schema.fromJsonString(RecallPickLogResultSchema))(stdout);
  expect(log.entries.map((entry) => [entry.sessionId, entry.record.type])).toEqual([
    ["session-b", "judge-failed"],
    ["session-a", "judged"],
  ]);
  const run = log.entries[1]?.record;
  expect(run?.type === "judged" && run.picks.map((pick) => pick.outcome)).toEqual(["delivered", "discarded"]);
  expect(log.statements).toEqual({ [derivation.id]: "Exports are named for what they do" });
  expect(log.unreadLines).toBe(1);

  const text = await runTastebud(store, store, ["hook", "log", "--session", "session-a"]);
  expect(text.stdout).toContain("next step: Rename the helpers.");
  expect(text.stdout).toContain("below the threshold");
});
