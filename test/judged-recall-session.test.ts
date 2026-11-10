/**
 * The Claude Code mod's session memory (plugins/tastebud/hooks/judged-recall-session.ts) over a fake
 * host whose `run` calls wait until a test answers them: when judges start, what rides on
 * which hook, and what a compaction makes stale.
 */
import { expect, test } from "bun:test";

import { createJudgedRecallSession, type JudgedRecallHost } from "../plugins/tastebud/hooks/judged-recall-session.ts";

interface FakeRun {
  readonly argv: ReadonlyArray<string>;
  readonly stdin: string | undefined;
  readonly answer: (ids: ReadonlyArray<string>) => Promise<void>;
}

/** The session asks for its id and cwd before it runs anything. */
const settle = () => Bun.sleep(0);

const fakeEngine = () => {
  const runs: Array<FakeRun> = [];
  const $: JudgedRecallHost = {
    tastebud: "/plugin/bin/tastebud",
    sessionPlace: async () => ({ id: "s-1", cwd: "/work" }),
    run: (argv, init) =>
      new Promise((resolve) => {
        runs.push({
          argv,
          stdin: init?.stdin,
          answer: async (ids) => {
            const picks = ids.map((id) => ({ id }));
            const injection = `block ${ids.join(" ")}`;
            resolve({ exitCode: 0, stdout: JSON.stringify({ requestId: `r-${ids.join("-")}`, picks, injection }) });
            // Lets the judge's continuation record what it picked.
            await Bun.sleep(0);
          },
        });
      }),
  };
  const judges = () => runs.filter((run) => run.argv[2] === "judge");
  const deliveries = () =>
    runs.filter((run) => run.argv[2] === "delivery").map((run) => `${run.argv[6]} ${run.argv.at(-1)}`);
  return { $, judges, deliveries };
};

test("a prompt's picks ride on the next tool result once, and the tenth tool call's judge is told they were sent", async () => {
  const { $, judges, deliveries } = fakeEngine();
  const session = createJudgedRecallSession();

  expect(session.ownerPrompted($, "rename the helpers")).toBeUndefined();
  await settle();
  const [onPrompt] = judges();
  // The owner's words go on stdin, never argv.
  expect(onPrompt?.argv).toContain("-");
  expect(onPrompt?.argv.join(" ")).not.toContain("rename the helpers");
  expect(onPrompt?.stdin).toBe("rename the helpers");
  await onPrompt?.answer(["b1"]);

  // A refused call carries nothing; what waits rides on the next one.
  expect(session.toolCallReturned($, { isRefused: true })).toBeUndefined();
  expect(session.toolCallReturned($, { isRefused: false })).toBe("block b1");
  expect(session.toolCallReturned($, { isRefused: false })).toBeUndefined();
  expect(deliveries()).toEqual(["r-b1 delivered"]);

  for (let call = 3; call <= 10; call++) session.toolCallReturned($, { isRefused: false });
  await settle();
  const [, onToolCalls] = judges();
  expect(onToolCalls?.argv).toContain("--exclude");
  expect(onToolCalls?.argv).toContain("b1");
  expect(onToolCalls?.argv).not.toContain("--prompt");
});

test("one judge at a time: a trigger that finds one running, or its picks waiting, is skipped", async () => {
  const { $, judges } = fakeEngine();
  const session = createJudgedRecallSession();

  session.ownerPrompted($, "first");
  session.ownerPrompted($, "second");
  await settle();
  expect(judges()).toHaveLength(1);
  await judges()[0]?.answer(["b1"]);
  // Ten refused calls make a judge due, but the picks they couldn't carry still wait.
  for (let call = 1; call <= 10; call++) session.toolCallReturned($, { isRefused: true });
  await settle();
  expect(judges()).toHaveLength(1);
});

test("after a compaction, waiting picks are stale, sent beliefs may go again, and a judge left from before neither blocks nor delivers", async () => {
  const { $, judges, deliveries } = fakeEngine();
  const session = createJudgedRecallSession();

  session.ownerPrompted($, "first");
  await settle();
  await judges()[0]?.answer(["b1"]);
  expect(session.toolCallReturned($, { isRefused: false })).toBe("block b1");
  session.ownerPrompted($, "second");
  await settle();
  const leftOver = judges()[1];

  session.contextReplaced($);
  session.ownerPrompted($, "third");
  await settle();
  expect(judges()).toHaveLength(3);
  const fresh = judges()[2];
  expect(fresh?.argv).not.toContain("--exclude");

  await leftOver?.answer(["b2"]);
  expect(deliveries()).toEqual(["r-b1 delivered", "r-b2 stale"]);
  expect(session.toolCallReturned($, { isRefused: false })).toBeUndefined();
  await fresh?.answer(["b1"]);
  expect(session.toolCallReturned($, { isRefused: false })).toBe("block b1");

  // Picks still waiting when the context goes are stale too.
  session.ownerPrompted($, "fourth");
  await settle();
  await judges()[3]?.answer(["b3"]);
  session.contextReplaced($);
  expect(deliveries().at(-1)).toBe("r-b3 stale");
  expect(session.toolCallReturned($, { isRefused: false })).toBeUndefined();
});
