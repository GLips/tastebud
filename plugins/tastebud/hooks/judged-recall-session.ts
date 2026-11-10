/**
 * What judged recall remembers in one Claude Code session, and every decision made from it: when a
 * judge starts, which picks wait for a carrier, what counts as sent in this context, and what a
 * compaction or /clear makes stale. Plain TypeScript over what it needs of the engine, so `bun test`
 * drives it with a fake; `judged-recall.ts` only wires it to the engine's events.
 */

/** A judge runs on the owner's prompt and again on every this-many-th tool call after it. */
const TOOL_CALLS_PER_JUDGE = 10;

/** The judge's own deadline is 30 s; past this the CLI is stopped and the session may judge again. */
const JUDGE_RUN_TIMEOUT_MS = 90_000;

/** Prompts the owner sent. Notifications, other agents' messages and scheduled prompts are not. */
const OWNER_ORIGINS: ReadonlySet<string> = new Set(["composer", "bridge", "sdk"]);

/**
 * What the session needs of the engine. The engine refuses a hooks module that hands `$` itself to
 * another module, so `judged-recall.ts` builds this from `$` in each hook.
 */
export interface JudgedRecallHost {
  /** The plugin's `tastebud` executable. */
  readonly tastebud: string;
  readonly sessionPlace: () => Promise<{ readonly id: string; readonly cwd: string }>;
  readonly run: (
    argv: ReadonlyArray<string>,
    init?: { stdin?: string; timeoutMs?: number },
  ) => Promise<{ readonly exitCode: number; readonly stdout: string }>;
}

/** The fields of a `prompt.submit` event that say whose prompt it is. */
interface SubmittedPrompt {
  readonly command?: unknown;
  readonly isMeta?: boolean | undefined;
  readonly origin: { readonly kind: string };
}

/** A prompt the owner typed or sent: no slash command, nothing the engine wrote, nobody else's. */
export const isOwnerPrompt = (prompt: SubmittedPrompt): boolean =>
  prompt.command === undefined && prompt.isMeta !== true && OWNER_ORIGINS.has(prompt.origin.kind);

/** One judge run's picks, waiting for a tool result or prompt to carry them. */
interface WaitingPicks {
  readonly session: string;
  readonly requestId: string;
  readonly ids: ReadonlyArray<string>;
  readonly injection: string;
}

/** What `hook judge --json` prints, when it picked anything; anything else counts as nothing picked. */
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

const reportDelivery = (host: JudgedRecallHost, picks: WaitingPicks, outcome: "delivered" | "stale") => {
  const argv = [host.tastebud, "hook", "delivery", "--session", picks.session, "--request", picks.requestId];
  // The log line is inspection history; losing one costs nothing the session needs.
  void host.run([...argv, "--outcome", outcome]).catch(() => undefined);
};

/** What a hook hands the agent: the block to attach, if anything waited. */
type CarriedInjection = string | undefined;

export interface JudgedRecallSession {
  /** The owner sent a prompt: what waits rides on it, and a judge starts on it. */
  readonly ownerPrompted: (host: JudgedRecallHost, text: string) => CarriedInjection;
  /** A main-agent tool call came back; every tenth since the prompt starts a judge. A refused one carries nothing. */
  readonly toolCallReturned: (host: JudgedRecallHost, call: { readonly isRefused: boolean }) => CarriedInjection;
  /** A compaction or /clear: nothing sent before counts, and picks judged before are stale. */
  readonly contextReplaced: (host: JudgedRecallHost) => void;
}

/**
 * One session's memory. It lives in the module, not $.state: a plugin reload forgets it, and a belief
 * may then be sent once more in that context. Nothing else depends on it.
 */
export const createJudgedRecallSession = (): JudgedRecallSession => {
  /** Bumped by each compaction and /clear; a judge started in an older context is stale. */
  let context = 0;
  /** Beliefs sent since the context began; the judge is never shown them again. */
  let delivered = new Set<string>();
  /**
   * The context of the judge running, if any. One judge per context: a trigger that finds one running
   * there is skipped. A judge left over from an older context blocks nothing; its picks come back stale.
   */
  let judgingIn: number | undefined;
  let waiting: WaitingPicks | undefined;
  let toolCallsSincePrompt = 0;

  /** The waiting block, now counted as sent in this context. */
  const takeWaiting = (host: JudgedRecallHost): CarriedInjection => {
    const picks = waiting;
    if (picks === undefined) return undefined;
    waiting = undefined;
    for (const id of picks.ids) delivered.add(id);
    reportDelivery(host, picks, "delivered");
    return picks.injection;
  };

  const runJudge = async (host: JudgedRecallHost, startedIn: number, prompt: string | undefined) => {
    const exclude = [...delivered].flatMap((id) => ["--exclude", id]);
    const { id: session, cwd } = await host.sessionPlace();
    const argv = [host.tastebud, "hook", "judge", "--session", session, "--in", cwd, "--json", ...exclude];
    // The prompt goes on stdin, out of `ps` and clear of argv's length limit.
    const ran = await (prompt === undefined
      ? host.run(argv, { timeoutMs: JUDGE_RUN_TIMEOUT_MS })
      : host.run([...argv, "--prompt", "-"], { stdin: prompt, timeoutMs: JUDGE_RUN_TIMEOUT_MS }));
    // A failed run has logged its own failure where it could; no store, no binary yet: nothing to do.
    if (ran.exitCode !== 0) return;
    const answer = readJudgeAnswer(ran.stdout);
    if (answer === undefined) return;
    const picks = { session, ...answer };
    if (startedIn === context) waiting = picks;
    else reportDelivery(host, picks, "stale");
  };

  /** Skipped while a judge runs in this context or its picks still wait. */
  const startJudge = (host: JudgedRecallHost, prompt?: string) => {
    if (judgingIn === context || waiting !== undefined) return;
    const startedIn = context;
    judgingIn = startedIn;
    // The session ending kills the run; the module goes with it, so nothing is left marked busy.
    void runJudge(host, startedIn, prompt)
      .catch(() => undefined)
      .finally(() => {
        if (judgingIn === startedIn) judgingIn = undefined;
      });
  };

  return {
    ownerPrompted: (host, text) => {
      toolCallsSincePrompt = 0;
      // Taken before the judge starts, so the judge is told these were sent.
      const injection = takeWaiting(host);
      startJudge(host, text);
      return injection;
    },
    toolCallReturned: (host, call) => {
      toolCallsSincePrompt += 1;
      const isJudgeDue = toolCallsSincePrompt % TOOL_CALLS_PER_JUDGE === 0;
      const injection = call.isRefused ? undefined : takeWaiting(host);
      if (isJudgeDue) startJudge(host);
      return injection;
    },
    contextReplaced: (host) => {
      context += 1;
      delivered = new Set();
      if (waiting !== undefined) reportDelivery(host, waiting, "stale");
      waiting = undefined;
    },
  };
};
