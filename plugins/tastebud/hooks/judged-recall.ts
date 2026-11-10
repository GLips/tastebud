/**
 * Judged recall's timing and delivery in Claude Code. After each owner prompt, and after every tenth
 * tool call since it, `tastebud hook judge` runs in the background; whatever it picks rides on the
 * next tool result or prompt, at most once per belief per context. Every judgement, the block's words
 * and the pick log live in the CLI; when to judge and what was sent live in `judged-recall-session.ts`.
 * This module only wires that to the engine's events.
 */
import type { EngineInterface, Register } from "claude-code";

import { createJudgedRecallSession, isOwnerPrompt, type JudgedRecallHost } from "./judged-recall-session.ts";

/** The engine as the session uses it: `$` stays in this module, as the engine requires. */
function judgedRecallHostOf($: EngineInterface): JudgedRecallHost {
  return {
    tastebud: `${$.plugin.root}/bin/tastebud`,
    sessionPlace: async () => {
      const [id, cwd] = await Promise.all([$.session.id(), $.session.cwd()]);
      return { id, cwd };
    },
    run: (argv, init) => $.process.run(argv, init),
  };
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
  const session = createJudgedRecallSession();

  on("prompt.submit", async ($, e, next) => {
    if (!isOwnerPrompt(e)) return next(e);
    const injection = session.ownerPrompted(judgedRecallHostOf($), e.text);
    return next(injection === undefined ? e : { ...e, context: [...(e.context ?? []), injection] });
  }).catch(passOn);

  on("tool.call", async ($, e, next) => {
    const result = await next(e);
    // A subagent's context is its own: nothing is counted or attached there.
    if (e.agentId !== undefined) return result;
    if (result.deny !== undefined) {
      session.toolCallReturned(judgedRecallHostOf($), { isRefused: true });
      return result;
    }
    const injection = session.toolCallReturned(judgedRecallHostOf($), { isRefused: false });
    return injection === undefined ? result : { ...result, context: [...(result.context ?? []), injection] };
  }).catch(passOn);

  on("session.compact", async ($, e, next) => {
    const compacted = await next(e);
    // A precompute installs nothing; the compaction that later uses it is its own event.
    if (e.agentId === undefined && e.trigger !== "precompute" && compacted.messages !== undefined)
      session.contextReplaced(judgedRecallHostOf($));
    return compacted;
  }).catch(passOn);

  on("session.end", async ($, e, next) => {
    if (e.reason === "clear") session.contextReplaced(judgedRecallHostOf($));
    return next(e);
  });
};
