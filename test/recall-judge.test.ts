/** The recall judge through `judgeRecallWindow`, with `claude` replaced by test/fake-claude.ts. */
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { judgeRecallWindow, RecallJudgeRunSettings } from "@tastebud/core/recall-judging";
import { RECALL_JUDGE_SLOTS_DIR } from "@tastebud/core/recall-session";
import { TasteStoreRoot } from "@tastebud/core/record-store";
import { Effect, Schema } from "effect";

import { makeTemporaryDirectory } from "./support.ts";

const FAKE_CLAUDE = join(import.meta.dir, "fake-claude.ts");
const decodeCapture = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ args: Schema.Array(Schema.String), prompt: Schema.String })),
);

const INPUT = {
  window: {
    user: "The bulk button doesn't look like a button. Group it with the volume section.",
    assistant: "Reading the button tokens first.",
    toolCalls: [{ tool: "Bash", summary: "Read cta-label colour tokens — grep -n cta-label tailwind.config.js" }],
  },
  beliefs: [
    {
      id: "no-nested-boxes",
      statement: "Don't nest bordered elements in tinted panels.",
      trigger: "When wrapping controls in a panel.",
    },
    { id: "glossary-terms", statement: "Use the glossary's canonical terms." },
  ],
};

const judge = (root: string, mode: "answer" | "hang", capture: string, deadlineMs = 10_000) =>
  judgeRecallWindow(INPUT).pipe(
    Effect.provideService(TasteStoreRoot, TasteStoreRoot.of({ root })),
    Effect.provideService(RecallJudgeRunSettings, {
      commandLine: [process.execPath, FAKE_CLAUDE, mode, capture],
      deadlineMs,
    }),
  );

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("the judge runs claude clean, keeps every offered pick once and records usage", async () => {
  const root = makeTemporaryDirectory("judge");
  const capture = join(root, "capture.json");

  const result = await Effect.runPromise(judge(root, "answer", capture));

  expect(result.nextStep).toBe("Wrap the bulk buttons in a tinted panel.");
  // The made-up id and the repeat are dropped; the pick below the threshold stays for the log.
  expect(result.picks).toEqual([
    { id: "no-nested-boxes", reason: "about to nest a bordered button in a panel", confidence: 0.9 },
    { id: "glossary-terms", reason: "loosely related", confidence: 0.2 },
  ]);
  expect(result.usage).toMatchObject({ inputTokens: 10_005, outputTokens: 120, costUsd: 0.02 });

  const seen = decodeCapture(readFileSync(capture, "utf8"));
  for (const flag of ["--model", "sonnet", "--safe-mode", "--no-session-persistence", "--strict-mcp-config"])
    expect(seen.args).toContain(flag);
  expect(seen.args[seen.args.indexOf("--tools") + 1]).toBe("");
  expect(seen.args[seen.args.indexOf("--system-prompt") + 1]).toContain("<example 7>");
  expect(seen.prompt).toContain(
    "no-nested-boxes: When wrapping controls in a panel. — Don't nest bordered elements in tinted panels.",
  );
  expect(seen.prompt).toContain("glossary-terms: Use the glossary's canonical terms.");
  expect(seen.prompt).toContain("- Bash: Read cta-label colour tokens");
  // Slots are released once the run ends.
  expect(existsSync(join(root, RECALL_JUDGE_SLOTS_DIR, "slot-0"))).toBe(false);
});

test("a judge past its deadline fails as timed out and its claude process is killed", async () => {
  const root = makeTemporaryDirectory("judge");
  const capture = join(root, "pid");

  const failure = await Effect.runPromise(Effect.flip(judge(root, "hang", capture, 1_500)));

  expect(failure._tag).toBe("HeadlessClaudeTimedOut");
  const pid = Number(readFileSync(capture, "utf8"));
  await Bun.sleep(100);
  expect(isAlive(pid)).toBe(false);
});

test("judges wait for one of three machine-wide slots, and a dead holder's slot is taken over", async () => {
  const root = makeTemporaryDirectory("judge");
  const slots = join(root, RECALL_JUDGE_SLOTS_DIR);
  mkdirSync(slots, { recursive: true });
  for (const slot of [0, 1, 2]) writeFileSync(join(slots, `slot-${slot}`), `${process.pid} held\n`);
  const capture = join(root, "capture.json");

  const waitStarted = performance.now();
  const blocked = await Effect.runPromise(Effect.flip(judge(root, "answer", capture, 800)));
  expect(blocked._tag).toBe("HeadlessClaudeTimedOut");
  // The wait ends at the deadline, not when the held slots go stale at twice it.
  expect(performance.now() - waitStarted).toBeLessThan(1_400);
  expect(existsSync(capture)).toBe(false);

  const exited = Bun.spawnSync([process.execPath, "-e", "0"]);
  writeFileSync(join(slots, "slot-1"), `${exited.pid} held\n`);
  const result = await Effect.runPromise(judge(root, "answer", capture));
  expect(result.picks.map((pick) => pick.id)).toContain("no-nested-boxes");
});

test("a judging process ended by a signal takes its claude process with it", async () => {
  const root = makeTemporaryDirectory("judge");
  const capture = join(root, "pid");
  const script = `
    import { judgeRecallWindow, RecallJudgeRunSettings } from "@tastebud/core/recall-judging";
    import { TasteStoreRoot } from "@tastebud/core/record-store";
    import { Effect } from "effect";
    await Effect.runPromise(judgeRecallWindow(${JSON.stringify(INPUT)}).pipe(
      Effect.provideService(TasteStoreRoot, TasteStoreRoot.of({ root: ${JSON.stringify(root)} })),
      Effect.provideService(RecallJudgeRunSettings, {
        commandLine: ${JSON.stringify([process.execPath, FAKE_CLAUDE, "hang", capture])},
        deadlineMs: 60_000,
      }),
    ));`;
  const judging = Bun.spawn([process.execPath, "-e", script], {
    cwd: import.meta.dir,
    stdout: "ignore",
    stderr: "ignore",
  });
  const pidOf = async (): Promise<number> =>
    existsSync(capture) && readFileSync(capture, "utf8") !== ""
      ? Number(readFileSync(capture, "utf8"))
      : Bun.sleep(50).then(pidOf);
  const pid = await pidOf();

  judging.kill("SIGTERM");
  await judging.exited;
  await Bun.sleep(100);
  expect(isAlive(pid)).toBe(false);
});
