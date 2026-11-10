/**
 * `tastebud hook judge` and `hook delivery` as the Claude Code plugin's mod runs them, with a stand-in
 * `claude` on PATH (test/fake-claude.ts): the block to hand the agent, the pick log, and its resolution.
 */
import { expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { RecallPickLogResultSchema, RecallSessionJudgeResultSchema } from "@tastebud/core/recall";
import type { TasteCaller } from "@tastebud/core/taste-caller";
import { Schema } from "effect";

import { assistantSays, midTurnMessage, ownerTurn, toolCall, writeTranscript } from "./claude-code-transcript.ts";
import {
  callerFor,
  captureOwnerWords,
  demoConfigText,
  makeGitRepo,
  makeTemporaryDirectory,
  makeTestStore,
  runOperation,
  runTastebud,
  tastebudProcessEnv,
} from "./support.ts";

const reviewer: TasteCaller = { via: "review", context: { places: [], origin: "unknown" } };
const decodeJudged = Schema.decodeUnknownSync(Schema.fromJsonString(RecallSessionJudgeResultSchema));
const decodeLog = Schema.decodeUnknownSync(Schema.fromJsonString(RecallPickLogResultSchema));
const decodeCapture = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ prompt: Schema.String })));

/** An environment whose `claude` is test/fake-claude.ts answering, its argv and stdin kept in the capture file. */
const fakeClaudeEnv = () => {
  const bin = makeTemporaryDirectory("fake-claude-bin");
  const capture = join(bin, "capture.json");
  writeFileSync(
    join(bin, "claude"),
    `#!/bin/sh\nexec "${process.execPath}" "${join(import.meta.dir, "fake-claude.ts")}" answer "${capture}" "$@"\n`,
  );
  chmodSync(join(bin, "claude"), 0o755);
  const env = tastebudProcessEnv({});
  return { capture, env: { ...env, PATH: `${bin}:${env["PATH"] ?? ""}` } };
};

const acceptBelief = async (root: string, caller: TasteCaller, statement: string) => {
  const source = await captureOwnerWords(root, caller, `About helpers: ${statement}`);
  const { derivation } = await runOperation(root, "propose", { kind: "belief", statement, supports: [source] }, caller);
  await runOperation(root, "decide", { ref: derivation.id, outcome: "accept" }, reviewer);
  return derivation.id;
};

test("hook judge hands over the confident picks as one block, leaves excluded beliefs unseen, and logs the run until hook delivery resolves it", async () => {
  const store = await makeTestStore(demoConfigText(`"git"`));
  const repo = makeGitRepo("git@github.com:acme/web.git");
  const inRepo = await callerFor(store, { cwd: repo });
  const statements = ["Helpers are named for what they do", "Helpers live beside their only caller"];
  const offered = [
    await acceptBelief(store, inRepo, statements[0]!),
    await acceptBelief(store, inRepo, statements[1]!),
  ];
  const sent = await acceptBelief(store, inRepo, "Helpers never re-export");
  const transcript = writeTranscript(makeTemporaryDirectory("judge-session"), [
    ownerTurn("tidy the helpers"),
    ...toolCall("Bash", { description: "List helpers", command: "ls src/helpers" }, "a.ts"),
    assistantSays("Reading them first."),
  ]);
  const { capture, env } = fakeClaudeEnv();
  const judgeArgs = ["hook", "judge", "--session", "s-1", "--in", repo, "--exclude", sent, "--transcript", transcript];

  // The mod hands the prompt over on stdin.
  const judged = await runTastebud(store, repo, [...judgeArgs, "--prompt", "-", "--json"], env, "rename them all");
  expect(judged.exitCode).toBe(0);
  const result = decodeJudged(judged.stdout);
  const seen = decodeCapture(readFileSync(capture, "utf8")).prompt;
  expect(seen).toContain("rename them all");
  expect(seen).not.toContain(sent);
  // The fake picks the first belief it was shown at 0.9 and the second at 0.2, below the threshold.
  const [first] = result.picks;
  expect(result.picks).toHaveLength(1);
  expect(offered).toContain(first?.id ?? "");
  expect(statements).toContain(first?.statement ?? "");
  expect(result.injection).toContain(`- ${first?.statement}`);
  expect(result.injection).toContain("say so in one line");

  const logOf = async () => decodeLog((await runTastebud(store, repo, ["hook", "log", "--json"])).stdout);
  const [waiting] = (await logOf()).entries;
  expect(waiting?.record.type === "judged" && waiting.record.trigger).toBe("prompt");
  expect(waiting?.record.type === "judged" && waiting.record.picks.map((pick) => pick.outcome)).toEqual([
    "waiting",
    "discarded",
  ]);

  const delivery = ["hook", "delivery", "--session", "s-1", "--request", result.requestId, "--outcome", "delivered"];
  expect((await runTastebud(store, repo, delivery)).exitCode).toBe(0);
  const [resolved] = (await logOf()).entries;
  expect(resolved?.record.type === "judged" && resolved.record.picks.map((pick) => pick.outcome)).toEqual([
    "delivered",
    "discarded",
  ]);
});

test("hook judge runs no model and logs nothing where no belief applies", async () => {
  const store = await makeTestStore(demoConfigText(`"git"`));
  const nowhere = makeTemporaryDirectory("judge-nowhere");
  const { capture, env } = fakeClaudeEnv();

  const judged = await runTastebud(store, nowhere, ["hook", "judge", "--session", "s-2", "--json"], env);
  expect(judged.exitCode).toBe(0);
  expect(decodeJudged(judged.stdout).picks).toEqual([]);
  expect(existsSync(capture)).toBe(false);
  expect(existsSync(join(store, ".index/recall/s-2"))).toBe(false);
});

test("hook judge shows the judge the trigger the owner set at accept, not the proposer's", async () => {
  const store = await makeTestStore(demoConfigText(`"git"`));
  const repo = makeGitRepo("git@github.com:acme/web.git");
  const inRepo = await callerFor(store, { cwd: repo });
  const source = await captureOwnerWords(store, inRepo, "Keep pull requests small.");
  const { derivation } = await runOperation(
    store,
    "propose",
    { kind: "belief", statement: "Keep pull requests small", trigger: "when opening a PR", supports: [source] },
    inRepo,
  );
  const ownerTrigger = "before splitting work into commits";
  await runOperation(store, "decide", { ref: derivation.id, outcome: "accept", trigger: ownerTrigger }, reviewer);
  // The fake answers about the first two beliefs it is shown.
  await acceptBelief(store, inRepo, "Helpers live beside their only caller");
  const { capture, env } = fakeClaudeEnv();

  const judged = await runTastebud(store, repo, ["hook", "judge", "--session", "s-3", "--prompt", "ship it"], env);
  expect(judged.exitCode).toBe(0);
  const seen = decodeCapture(readFileSync(capture, "utf8")).prompt;
  expect(seen).toContain(ownerTrigger);
  expect(seen).not.toContain("when opening a PR");
});

test("hook judge shows the judge beliefs scoped where the agent's tools touched files, not only where the session runs", async () => {
  const store = await makeTestStore(demoConfigText(`"git"`));
  const web = makeGitRepo("git@github.com:acme/web.git");
  const billing = makeGitRepo("https://github.com/acme/billing-api.git");
  await acceptBelief(store, await callerFor(store, { cwd: web }), "Helpers are named for what they do");
  const billingOnly = "Invoices are never deleted, only voided";
  await acceptBelief(store, await callerFor(store, { cwd: billing }), billingOnly);
  const transcript = writeTranscript(makeTemporaryDirectory("judge-session"), [
    ownerTurn("fix the invoice cleanup"),
    ...toolCall("Edit", { file_path: join(billing, "invoices.ts"), old_string: "a", new_string: "b" }, "ok"),
  ]);
  const { capture, env } = fakeClaudeEnv();

  const judgeArgs = ["hook", "judge", "--session", "s-4", "--in", web, "--transcript", transcript];
  expect((await runTastebud(store, web, judgeArgs, env)).exitCode).toBe(0);
  expect(decodeCapture(readFileSync(capture, "utf8")).prompt).toContain(billingOnly);
});

test("a judge on tool calls reads a message the owner sent mid-turn as their latest", async () => {
  const store = await makeTestStore(demoConfigText(`"git"`));
  const repo = makeGitRepo("git@github.com:acme/web.git");
  const inRepo = await callerFor(store, { cwd: repo });
  await acceptBelief(store, inRepo, "Helpers are named for what they do");
  await acceptBelief(store, inRepo, "Helpers live beside their only caller");
  const transcript = writeTranscript(makeTemporaryDirectory("judge-session"), [
    ownerTurn("tidy the helpers"),
    ...toolCall("Bash", { description: "List helpers", command: "ls src/helpers" }, "a.ts"),
    midTurnMessage("actually, leave the date helpers alone"),
    midTurnMessage("build finished", "task-notification"),
  ]);
  const { capture, env } = fakeClaudeEnv();

  const judgeArgs = ["hook", "judge", "--session", "s-5", "--in", repo, "--transcript", transcript];
  expect((await runTastebud(store, repo, judgeArgs, env)).exitCode).toBe(0);
  const seen = decodeCapture(readFileSync(capture, "utf8")).prompt;
  expect(seen).toContain("leave the date helpers alone");
  expect(seen).not.toContain("tidy the helpers");
});
