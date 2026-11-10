/**
 * Judged recall's timing and delivery in Claude Code. After each owner prompt, and after every tenth
 * tool call since it, this starts `tastebud hook judge` in the background; whatever it picks rides on
 * the next tool result or prompt, at most once per belief per context. Every judgement, the block's
 * words and the pick log live in the CLI: this module only decides when, and remembers what was sent.
 */
import type { EngineInterface, PromptOrigin, Register } from "claude-code";

/** A judge runs on the owner's prompt and again on every this-many-th tool call after it. */
const TOOL_CALLS_PER_JUDGE = 10;

/** The judge's own deadline is 30 s; past this the CLI is stopped and the session may judge again. */
const JUDGE_RUN_TIMEOUT_MS = 90_000;

/** Prompts the owner sent. Notifications, other agents' messages and scheduled prompts are not. */
const OWNER_ORIGINS: ReadonlySet<PromptOrigin["kind"]> = new Set(["composer", "bridge", "sdk"]);

/** One judge run's picks, waiting for a tool result or prompt to carry them. */
interface WaitingPicks {
  readonly session: string;
  readonly requestId: string;
  readonly ids: ReadonlyArray<string>;
  readonly injection: string;
}

/** What `hook judge --json` prints; anything else is treated as nothing picked. */
const readJudgeAnswer = (stdout: string) => {
  const answer: unknown = JSON.parse(stdout);
  if (typeof answer !== "object" || answer === null) return undefined;
  if (!("requestId" in answer) || !("picks" in answer) || !("injection" in answer)) return undefined;
  const { requestId, picks, injection } = answer;
  if (typeof requestId !== "string" || typeof injection !== "string" || !Array.isArray(picks)) return undefined;
  const ids = picks.flatMap((pick: unknown) =>
    typeof pick === "object" && pick !== null && "id" in pick && typeof pick.id === "string" ? [pick.id] : [],
  );
  return ids.length === 0 ? undefined : { requestId, ids, injection };
};

/**
 * What one session remembers. Module memory, not $.state: a reload of the plugin forgets it, and a
 * belief may then be sent once more in that context. Nothing else depends on it.
 */
interface RecallSessionMemory {
  /** Bumped by each compaction and /clear; a judge started in an older context is stale. */
  context: number;
  /** Beliefs sent since the context began; the judge is never shown them again. */
  delivered: Set<string>;
  /** One judge per session; a trigger that finds one running, or picks still waiting, is skipped. */
  isJudging: boolean;
  waiting: WaitingPicks | undefined;
  toolCallsSincePrompt: number;
}

function tastebudCommand($: EngineInterface): string {
  return `${$.plugin.root}/bin/tastebud`;
}

function reportDelivery($: EngineInterface, picks: WaitingPicks, outcome: "delivered" | "stale"): void {
  const argv = [tastebudCommand($), "hook", "delivery", "--session", picks.session, "--request", picks.requestId];
  // The log line is inspection history; losing one costs nothing the session needs.
  void $.process.run([...argv, "--outcome", outcome]).catch(() => undefined);
}

/** The waiting block, now counted as sent in this context; undefined when nothing waits. */
function takeWaitingInjection($: EngineInterface, memory: RecallSessionMemory): string | undefined {
  const picks = memory.waiting;
  if (picks === undefined) return undefined;
  memory.waiting = undefined;
  for (const id of picks.ids) memory.delivered.add(id);
  reportDelivery($, picks, "delivered");
  return picks.injection;
}

function startNewContext($: EngineInterface, memory: RecallSessionMemory): void {
  memory.context += 1;
  memory.delivered = new Set();
  if (memory.waiting !== undefined) reportDelivery($, memory.waiting, "stale");
  memory.waiting = undefined;
}

async function runJudge($: EngineInterface, memory: RecallSessionMemory, prompt: string | undefined): Promise<void> {
  const startedIn = memory.context;
  const exclude = [...memory.delivered].flatMap((id) => ["--exclude", id]);
  const [session, cwd] = await Promise.all([$.session.id(), $.session.cwd()]);
  const argv = [tastebudCommand($), "hook", "judge", "--session", session, "--in", cwd, "--json", ...exclude];
  const ran = await $.process.run(prompt === undefined ? argv : [...argv, "--prompt", prompt], {
    timeoutMs: JUDGE_RUN_TIMEOUT_MS,
  });
  // A failed run has logged its own failure where it could; no store, no binary yet: nothing to do.
  if (ran.exitCode !== 0) return;
  const answer = readJudgeAnswer(ran.stdout);
  if (answer === undefined) return;
  const picks = { session, ...answer };
  if (startedIn === memory.context) memory.waiting = picks;
  else reportDelivery($, picks, "stale");
}

function startJudge($: EngineInterface, memory: RecallSessionMemory, prompt?: string): void {
  if (memory.isJudging || memory.waiting !== undefined) return;
  memory.isJudging = true;
  // The session ending kills the run; the module goes with it, so nothing is left marked busy.
  void runJudge($, memory, prompt)
    .catch(() => undefined)
    .finally(() => {
      memory.isJudging = false;
    });
}

/**
 * Recall never stands in the way: a hook of this module that fails lets the prompt, the tool call or
 * the compaction go on as if it weren't here, and a `next` it already called is replayed, not rerun.
 */
function passOn<E, R>(_: unknown, e: E, next: (e: E) => R): R {
  return next(e);
}

export const register: Register = (on, options) => {
  if (options["recall"] === false) return;
  const memory: RecallSessionMemory = {
    context: 0,
    delivered: new Set(),
    isJudging: false,
    waiting: undefined,
    toolCallsSincePrompt: 0,
  };

  on("prompt.submit", async ($, e, next) => {
    if (e.command !== undefined || e.isMeta === true || !OWNER_ORIGINS.has(e.origin.kind)) return next(e);
    memory.toolCallsSincePrompt = 0;
    const injection = takeWaitingInjection($, memory);
    startJudge($, memory, e.text);
    return next(injection === undefined ? e : { ...e, context: [...(e.context ?? []), injection] });
  }).catch(passOn);

  on("tool.call", async ($, e, next) => {
    const result = await next(e);
    // A subagent's context is its own: nothing is counted or attached there.
    if (e.agentId !== undefined) return result;
    memory.toolCallsSincePrompt += 1;
    const isJudgeDue = memory.toolCallsSincePrompt % TOOL_CALLS_PER_JUDGE === 0;
    // A refused call carries no context; what waits rides on the next one, and no judge starts meanwhile.
    if (result.deny !== undefined) {
      if (isJudgeDue) startJudge($, memory);
      return result;
    }
    // Taken before a judge starts, so the judge is told these were sent.
    const injection = takeWaitingInjection($, memory);
    if (isJudgeDue) startJudge($, memory);
    return injection === undefined ? result : { ...result, context: [...(result.context ?? []), injection] };
  }).catch(passOn);

  on("session.compact", async ($, e, next) => {
    const compacted = await next(e);
    // A precompute installs nothing; the compaction that later uses it is its own event.
    if (e.agentId === undefined && e.trigger !== "precompute" && compacted.messages !== undefined)
      startNewContext($, memory);
    return compacted;
  }).catch(passOn);

  on("session.end", async ($, e, next) => {
    if (e.reason === "clear") startNewContext($, memory);
    return next(e);
  });
};
