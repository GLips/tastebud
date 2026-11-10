/**
 * The one module that runs `claude -p`. Every customisation is off (settings, hooks, plugins, MCP,
 * tools, session files), so the model can't reach Tastebud or Graham's setup and the run leaves no
 * transcript behind. The caller supplies the answer's schema; this module knows only the CLI's JSON
 * envelope.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Clock, Duration, Effect, Option, Schema } from "effect";

import { processEnvironment } from "#core/env.ts";

import { claimFileAgeMs, isClaimHolderDead, releaseClaimFile, tryCreateClaimFile } from "./claim-files.ts";
import {
  HeadlessClaudeOutputInvalid,
  HeadlessClaudeRunFailed,
  HeadlessClaudeTimedOut,
} from "./headless-claude-errors.ts";

/**
 * Verified on Claude Code 2.1.321: with these no hook fires and no Tastebud text reaches the model.
 * `--bare` would do the same but refuses subscription login.
 */
const CLEAN_CLAUDE_FLAGS = [
  "--safe-mode",
  "--setting-sources",
  "",
  "--strict-mcp-config",
  "--no-session-persistence",
  "--tools",
  "",
];

const SLOT_POLL = Duration.millis(200);

export interface HeadlessClaudeRequest {
  /** The executable and any leading arguments; tests point this at a fake. */
  readonly commandLine: ReadonlyArray<string>;
  readonly model: string;
  readonly effort: "low" | "medium" | "high";
  readonly systemPrompt: string;
  /** Sent on stdin: argv would show transcript text in `ps` and has a length limit. */
  readonly prompt: string;
  readonly jsonSchema: object;
  /** Covers waiting for a slot and the run itself. The child is killed when it passes. */
  readonly deadlineMs: number;
  /** Cross-process cap: at most `limit` runs hold a `slot-<n>` file in `dir` at once. */
  readonly slots: { readonly dir: string; readonly limit: number };
}

export interface HeadlessClaudeUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  /** Wall time of the `claude` process, not counting the wait for a slot. */
  readonly durationMs: number;
}

const OptionalCount = Schema.optional(Schema.Finite);

const ClaudePrintEnvelopeSchema = Schema.Struct({
  is_error: Schema.Boolean,
  subtype: Schema.optional(Schema.String),
  result: Schema.optional(Schema.String),
  structured_output: Schema.optional(Schema.Unknown),
  total_cost_usd: Schema.optional(Schema.Finite),
  usage: Schema.optional(
    Schema.Struct({
      input_tokens: OptionalCount,
      cache_creation_input_tokens: OptionalCount,
      cache_read_input_tokens: OptionalCount,
      output_tokens: OptionalCount,
    }),
  ),
});
const decodeClaudePrintEnvelope = Schema.decodeUnknownOption(Schema.fromJsonString(ClaudePrintEnvelopeSchema));

const clipProblem = (text: string) => text.trim().slice(0, 400);

/** A slot whose holder died, or that outlived any run's deadline (a reused pid), is free again. */
const takeSlot = (slots: HeadlessClaudeRequest["slots"], deadlineMs: number) => {
  const token = `${process.pid} ${randomUUID()}\n`;
  const isStale = (path: string, content: string) =>
    isClaimHolderDead(content) === true || (claimFileAgeMs(path) ?? 0) > deadlineMs * 2;
  const attempt = Effect.try({
    try: () => {
      mkdirSync(slots.dir, { recursive: true });
      for (let slot = 0; slot < slots.limit; slot++) {
        const path = join(slots.dir, `slot-${slot}`);
        if (tryCreateClaimFile(path, token, isStale)) return path;
      }
      return undefined;
    },
    catch: (error) => new HeadlessClaudeRunFailed({ problem: `couldn't take a slot: ${String(error)}` }),
  });
  const waitForSlot = Effect.gen(function* () {
    let path = yield* attempt;
    while (path === undefined) {
      yield* Effect.sleep(SLOT_POLL);
      path = yield* attempt;
    }
    return path;
  });
  return Effect.acquireRelease(waitForSlot, (path) => Effect.sync(() => releaseClaimFile(path, token)));
};

const claudeArguments = (request: HeadlessClaudeRequest) => [
  ...request.commandLine,
  "-p",
  "--model",
  request.model,
  ...CLEAN_CLAUDE_FLAGS,
  "--system-prompt",
  request.systemPrompt,
  "--output-format",
  "json",
  "--effort",
  request.effort,
  "--json-schema",
  JSON.stringify(request.jsonSchema),
];

/** The child dies with the scope, so an interrupted or timed-out run leaves no `claude` behind. */
const spawnClaude = (request: HeadlessClaudeRequest) =>
  Effect.acquireRelease(
    Effect.try({
      try: () =>
        Bun.spawn(claudeArguments(request), {
          cwd: tmpdir(),
          env: processEnvironment(),
          stdin: new Blob([request.prompt]),
          stdout: "pipe",
          stderr: "pipe",
        }),
      catch: (error) => new HeadlessClaudeRunFailed({ problem: `couldn't start claude: ${String(error)}` }),
    }),
    (child) =>
      Effect.sync(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }),
  );

const runOnce = <A>(request: HeadlessClaudeRequest, answerSchema: Schema.Decoder<A>) =>
  Effect.gen(function* () {
    yield* takeSlot(request.slots, request.deadlineMs);
    const startedAt = yield* Clock.currentTimeMillis;
    const child = yield* spawnClaude(request);
    const [stdout, stderr, exitCode] = yield* Effect.tryPromise({
      try: () => Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]),
      catch: (error) => new HeadlessClaudeRunFailed({ problem: String(error) }),
    });
    const durationMs = (yield* Clock.currentTimeMillis) - startedAt;
    const envelope = decodeClaudePrintEnvelope(stdout);
    if (Option.isNone(envelope))
      return yield* new HeadlessClaudeRunFailed({
        problem: `claude exited ${exitCode} without a readable result: ${clipProblem(stderr || stdout)}`,
      });
    const answer = envelope.value;
    if (answer.is_error)
      return yield* new HeadlessClaudeRunFailed({
        problem: `${answer.subtype ?? "error"}: ${clipProblem(answer.result ?? stderr)}`,
      });
    if (answer.structured_output === undefined)
      return yield* new HeadlessClaudeOutputInvalid({ problem: "claude returned no structured output" });
    const decoded = yield* Schema.decodeEffect(answerSchema)(answer.structured_output).pipe(
      Effect.mapError((error) => new HeadlessClaudeOutputInvalid({ problem: error.message })),
    );
    const usage = answer.usage ?? {};
    return {
      answer: decoded,
      usage: {
        inputTokens:
          (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
        outputTokens: usage.output_tokens ?? 0,
        costUsd: answer.total_cost_usd ?? 0,
        durationMs: Math.round(durationMs),
      } satisfies HeadlessClaudeUsage,
    };
  }).pipe(Effect.scoped);

/**
 * Runs one `claude -p` with a JSON schema and hands its structured output, still unknown, to the
 * caller's schema, which must match `jsonSchema`. No retry: a failed run is reported, and the next trigger runs again.
 */
export const runHeadlessClaude = <A>(request: HeadlessClaudeRequest, answerSchema: Schema.Decoder<A>) =>
  runOnce(request, answerSchema).pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(request.deadlineMs),
      orElse: () => Effect.fail(new HeadlessClaudeTimedOut({ deadlineMs: request.deadlineMs })),
    }),
  );
