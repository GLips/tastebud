/** `tastebud hook prompt`, `hook preview`, `hook log` and `tastebud mcp`: how agents' harnesses reach Tastebud. */
import { resolve } from "node:path";

import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import { runTastebudHookPrompt } from "#cli/features/prompt-hook/index.server.ts";
import { serveTastebudMcp } from "#cli/infrastructure/mcp-server.ts";
import { processCurrentDirectory } from "#cli/infrastructure/process-arguments.ts";
import { contextFlags, definedFields, jsonFlag, optionalTextFlag, storeFlag } from "#cli/shared/cli-flags.ts";

import { describedAs, runCliOperation } from "./run-cli-operation.ts";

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

// `main.ts` runs the hook before this tree loads; this registration is what `tastebud hook --help` lists.
const hookPromptCommand = Command.make("prompt", { store: storeFlag }, ({ store }) =>
  Effect.promise(() => runTastebudHookPrompt(Option.getOrUndefined(store))),
).pipe(
  Command.withDescription(
    'Claude Code UserPromptSubmit hook: reads the event JSON on stdin, prints what to inject, always exits 0. Install: {"type":"command","command":"tastebud hook prompt"}',
  ),
);

export const hookCommand = Command.make("hook").pipe(
  Command.withDescription(
    "Agent hooks: `prompt` to install, `preview` to run the recall judge once, `log` for what it picked",
  ),
  Command.withSubcommands([hookPromptCommand, hookPreviewCommand, hookLogCommand]),
);

export const mcpCommand = Command.make("mcp", { store: storeFlag }, ({ store }) =>
  serveTastebudMcp(Option.getOrUndefined(store)),
).pipe(
  Command.withDescription(
    "Serve Tastebud's MCP tool, capture, over stdio. Install: claude mcp add tastebud -- tastebud mcp",
  ),
);
