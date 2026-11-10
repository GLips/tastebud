/** `tastebud hook judge`, `hook delivery`, `hook preview`, `hook log` and `tastebud mcp`: how agents' harnesses reach Tastebud. */
import { resolve } from "node:path";

import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import { serveTastebudMcp } from "#cli/infrastructure/mcp-server.ts";
import { processCurrentDirectory } from "#cli/infrastructure/process-arguments.ts";
import {
  contextFlags,
  definedFields,
  jsonFlag,
  optionalTextFlag,
  repeatableTextFlag,
  storeFlag,
} from "#cli/shared/cli-flags.ts";

import { describedAs, readTextOrStdin, runCliOperation } from "./run-cli-operation.ts";

const hookPreviewCommand = Command.make(
  "preview",
  {
    prompt: Argument.String("prompt").pipe(
      Argument.withDescription("The owner's message, as if just sent (default: the transcript's latest)"),
      Argument.optional,
    ),
    ...contextFlags,
    transcript: optionalTextFlag(
      "transcript",
      "A Claude Code transcript (.jsonl); the judge reads its latest exchange and tool calls",
    ),
    json: jsonFlag,
    store: storeFlag,
  },
  ({ json, store, transcript, ...flags }) =>
    runCliOperation(
      "hook-preview",
      {
        ...definedFields(flags),
        // Core reads the file from wherever it runs; a path typed here means here.
        ...(Option.isSome(transcript) && { transcript: resolve(processCurrentDirectory(), transcript.value) }),
      },
      { store, json },
    ),
).pipe(
  describedAs("hook-preview"),
  Command.withExamples([
    {
      command: "tastebud hook preview --transcript ~/.claude/projects/-code-web/<session>.jsonl",
      description: "What the judge would pick at that session's latest moment",
    },
    { command: 'tastebud hook preview "tidy up the exports"', description: "A prompt on its own, here" },
  ]),
);

const hookLogCommand = Command.make(
  "log",
  {
    session: optionalTextFlag("session", "One session's log (default: every session, most recent first)"),
    limit: Flag.optional(Flag.Int("limit")).pipe(Flag.withDescription("How many judge runs, newest first")),
    json: jsonFlag,
    store: storeFlag,
  },
  ({ json, store, ...flags }) => runCliOperation("hook-log", definedFields(flags), { store, json }),
).pipe(describedAs("hook-log"));

const hookJudgeCommand = Command.make(
  "judge",
  {
    session: Flag.String("session").pipe(Flag.withDescription("The Claude Code session id")),
    in: optionalTextFlag("in", "The session's working directory (default: the current directory)"),
    prompt: optionalTextFlag(
      "prompt",
      "The owner's message just sent, `-` to read it from stdin (it stays out of `ps`); given, the run is on the prompt",
    ),
    exclude: repeatableTextFlag("exclude", "A belief id already sent in this context"),
    transcript: optionalTextFlag("transcript", "The session's transcript (default: found by the session id)"),
    json: jsonFlag,
    store: storeFlag,
  },
  ({ json, store, transcript, prompt, ...flags }) =>
    Effect.gen(function* () {
      yield* runCliOperation(
        "hook-judge",
        {
          ...definedFields(flags),
          ...(Option.isSome(prompt) && { prompt: yield* readTextOrStdin(prompt.value) }),
          ...(Option.isSome(transcript) && { transcript: resolve(processCurrentDirectory(), transcript.value) }),
        },
        { store, json },
      );
    }),
).pipe(describedAs("hook-judge"));

const hookDeliveryCommand = Command.make(
  "delivery",
  {
    session: Flag.String("session").pipe(Flag.withDescription("The Claude Code session id")),
    request: Flag.String("request").pipe(Flag.withDescription("The requestId `hook judge` printed")),
    outcome: Flag.Literals("outcome", ["delivered", "stale"]).pipe(
      Flag.withDescription("delivered: handed to the agent; stale: dropped because the context was compacted first"),
    ),
    json: jsonFlag,
    store: storeFlag,
  },
  ({ json, store, ...flags }) => runCliOperation("hook-delivery", definedFields(flags), { store, json }),
).pipe(describedAs("hook-delivery"));

export const hookCommand = Command.make("hook").pipe(
  Command.withDescription(
    "Judged recall: `judge` and `delivery` for a session's harness (the Claude Code plugin runs them), `preview` to run the recall judge once, `log` for what it picked",
  ),
  Command.withSubcommands([hookJudgeCommand, hookDeliveryCommand, hookPreviewCommand, hookLogCommand]),
);

export const mcpCommand = Command.make("mcp", { store: storeFlag }, ({ store }) =>
  serveTastebudMcp(Option.getOrUndefined(store)),
).pipe(
  Command.withDescription(
    "Serve Tastebud's MCP tool, capture, over stdio. Install: claude mcp add tastebud -- tastebud mcp",
  ),
);
