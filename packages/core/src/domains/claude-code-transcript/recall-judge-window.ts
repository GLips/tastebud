/**
 * The recall judge's window, read from the tail of a Claude Code transcript: the owner's latest
 * message, the agent's latest visible text and its recent tool calls, each one line of name and
 * input, never results; and the files those calls touched, which widen where recall applies.
 * Only what follows the latest `compact_boundary` counts. Tool summaries follow
 * the judge eval's (`~/tmp/tb-judge-eval`, `summarizeTool`) so the judge sees what it was tuned on.
 */
import { Option, Schema } from "effect";

import {
  clipRecallJudgeText,
  RECALL_JUDGE_WINDOW_LIMITS,
  type RecallJudgeWindow,
} from "#core/domains/recall-judge/index.ts";

import { isRealUserMessage, userTextOf } from "./owner-messages.ts";
import { textOfBlock, transcriptRecordOf } from "./transcript-records.ts";

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const OptionalText = Schema.optionalKey(Schema.String);

/** The input fields tool summaries read. A field of another type fails the whole input, which then shows as JSON. */
const SummarizedToolInputSchema = Schema.Struct({
  description: OptionalText,
  command: OptionalText,
  file_path: OptionalText,
  content: OptionalText,
  old_string: OptionalText,
  new_string: OptionalText,
  pattern: OptionalText,
  path: OptionalText,
  prompt: OptionalText,
  skill: OptionalText,
  args: OptionalText,
  url: OptionalText,
  query: OptionalText,
  edits: Schema.optionalKey(Schema.Array(Schema.Json)),
});
type SummarizedToolInput = typeof SummarizedToolInputSchema.Type;

const decodeSummarizedToolInput = Schema.decodeUnknownOption(SummarizedToolInputSchema);

const ToolUseRecordSchema = Schema.Struct({
  type: Schema.Literal("assistant"),
  isSidechain: Schema.optionalKey(Schema.Boolean),
  message: Schema.Struct({
    content: Schema.Array(
      Schema.Union([
        Schema.Struct({ type: Schema.Literal("tool_use"), name: Schema.String, input: Schema.Json }),
        Schema.Struct({ type: Schema.String }),
      ]),
    ),
  }),
});

const decodeToolUseRecord = Schema.decodeUnknownOption(Schema.fromJsonString(ToolUseRecordSchema));

/** The tools that name a file they read or change. */
const FILE_ACCESS_BY_TOOL = new Map<string, "modified" | "read">([
  ["Edit", "modified"],
  ["Write", "modified"],
  ["MultiEdit", "modified"],
  ["NotebookEdit", "modified"],
  ["Read", "read"],
]);

const decodeFileToolInput = Schema.decodeUnknownOption(
  Schema.Struct({ file_path: OptionalText, notebook_path: OptionalText }),
);

/**
 * Files the tool calls named, changed ones first, latest first within each. Only a tool's file
 * argument counts: a path the agent merely wrote in prose or a command never widens scope.
 */
const touchedFilesOf = (calls: ReadonlyArray<{ readonly name: string; readonly input: Schema.Json }>) => {
  const touches = calls.toReversed().flatMap((call) => {
    const access = FILE_ACCESS_BY_TOOL.get(call.name);
    const input = Option.getOrUndefined(decodeFileToolInput(call.input));
    const path = input?.file_path ?? input?.notebook_path;
    return access === undefined || path === undefined ? [] : [{ path, access }];
  });
  const modified = touches.filter((touch) => touch.access === "modified");
  const read = touches.filter((touch) => touch.access === "read");
  return [...new Set([...modified, ...read].map((touch) => touch.path))];
};

/** What the judge is shown, and the files its tool calls touched. */
export interface ClaudeCodeRecallJudgeReading {
  readonly window: RecallJudgeWindow;
  /** As the tools named them, absolute or relative to the session's directory. */
  readonly touchedFiles: ReadonlyArray<string>;
}

/** Files under the session's directory are shown relative to it, so paths stay short. */
const shortPath = (path: string | undefined, cwd: string | undefined) => {
  if (path === undefined) return "";
  return cwd !== undefined && path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path;
};

const summarizeKnownToolInput = (name: string, input: SummarizedToolInput, cwd: string | undefined) => {
  const within = input.path === undefined ? "" : ` in ${shortPath(input.path, cwd)}`;
  const file = shortPath(input.file_path, cwd);
  switch (name) {
    case "Bash":
      return `${input.description === undefined ? "" : `${input.description} — `}${input.command ?? ""}`;
    case "Read":
      return file;
    case "Write":
      return `${file} (${(input.content ?? "").length} chars)`;
    case "Edit":
      return `${file}: "${clipRecallJudgeText(oneLine(input.old_string ?? ""), 40)}" -> "${clipRecallJudgeText(oneLine(input.new_string ?? ""), 50)}"`;
    case "MultiEdit":
      return `${file} (${(input.edits ?? []).length} edits)`;
    case "Grep":
      return `"${input.pattern ?? ""}"${within}`;
    case "Glob":
      return `${input.pattern ?? ""}${within}`;
    case "Task":
    case "Agent":
      return `${input.description ?? ""} — ${input.prompt ?? ""}`;
    case "Skill":
      return `${input.skill ?? ""} ${input.args ?? ""}`;
    case "WebFetch":
      return input.url ?? "";
    case "WebSearch":
      return `"${input.query ?? ""}"`;
    default:
      return undefined;
  }
};

/** One line for a tool call, as the judge eval wrote them; an unfamiliar tool shows its input as JSON. */
const summarizeToolInput = (name: string, input: Schema.Json, cwd: string | undefined) => {
  const known = Option.getOrUndefined(decodeSummarizedToolInput(input));
  return (known === undefined ? undefined : summarizeKnownToolInput(name, known, cwd)) ?? JSON.stringify(input);
};

/**
 * `lines` are whole JSONL lines from the end of the transcript; `cwd` shortens paths under it. An
 * empty string means that part is missing, as in a session's first prompt.
 */
export const readClaudeCodeRecallJudgeWindow = (
  lines: ReadonlyArray<string>,
  cwd?: string,
): ClaudeCodeRecallJudgeReading => {
  const boundary = lines.findLastIndex((line) => {
    const record = transcriptRecordOf(line);
    return record?.type === "system" && record.subtype === "compact_boundary";
  });
  const current = lines.slice(boundary + 1);
  const records = current.map(transcriptRecordOf).filter((record) => record !== undefined);
  const user = records.findLast(isRealUserMessage);
  const assistantText = records
    .flatMap((record) =>
      record.type === "assistant" && record.isSidechain !== true ? record.message.content.map(textOfBlock) : [],
    )
    .findLast((text) => text !== undefined);
  const calls = current
    .flatMap((line) => {
      const record = Option.getOrUndefined(decodeToolUseRecord(line));
      if (record === undefined || record.isSidechain === true) return [];
      return record.message.content.flatMap((block) => ("name" in block ? [block] : []));
    })
    .slice(-RECALL_JUDGE_WINDOW_LIMITS.toolCalls);
  const toolCalls = calls.map((block) => ({
    tool: block.name,
    summary: clipRecallJudgeText(
      oneLine(summarizeToolInput(block.name, block.input, cwd)),
      RECALL_JUDGE_WINDOW_LIMITS.toolCallSummaryChars,
    ),
  }));
  return {
    window: {
      user: user === undefined ? "" : clipRecallJudgeText(userTextOf(user), RECALL_JUDGE_WINDOW_LIMITS.userChars),
      assistant: clipRecallJudgeText(assistantText ?? "", RECALL_JUDGE_WINDOW_LIMITS.assistantChars),
      toolCalls,
    },
    touchedFiles: touchedFilesOf(calls),
  };
};
