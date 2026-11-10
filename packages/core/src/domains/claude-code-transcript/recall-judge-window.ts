/**
 * The recall judge's window, read from the tail of a Claude Code transcript: the owner's latest
 * message, the agent's latest visible text and its recent tool calls, each one line of name and
 * input, never results. Only what follows the latest `compact_boundary` counts. Tool summaries follow
 * the judge eval's (`~/tmp/tb-judge-eval`, `summarizeTool`) so the judge sees what it was tuned on.
 */
import { Option, Schema } from "effect";

import { RECALL_JUDGE_WINDOW_LIMITS, type RecallJudgeWindow } from "#core/domains/recall-judge/index.ts";

import { isRealUserMessage, userTextOf } from "./previous-turn.ts";
import { textOfBlock, transcriptRecordOf } from "./transcript-records.ts";

const ClippedMarker = " […] ";

/**
 * At most `limit` characters, keeping both ends: a turn's conclusion (the tail) usually matters
 * most, its opening says what it was about.
 */
const clipRecallJudgeText = (text: string, limit: number): string => {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  const room = limit - ClippedMarker.length;
  const head = Math.floor(room * 0.35);
  return `${trimmed.slice(0, head)}${ClippedMarker}${trimmed.slice(trimmed.length - (room - head))}`;
};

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
export const readClaudeCodeRecallJudgeWindow = (lines: ReadonlyArray<string>, cwd?: string): RecallJudgeWindow => {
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
  const toolCalls = current
    .flatMap((line) => {
      const record = Option.getOrUndefined(decodeToolUseRecord(line));
      if (record === undefined || record.isSidechain === true) return [];
      return record.message.content.flatMap((block) => ("name" in block ? [block] : []));
    })
    .slice(-RECALL_JUDGE_WINDOW_LIMITS.toolCalls)
    .map((block) => ({
      tool: block.name,
      summary: clipRecallJudgeText(
        oneLine(summarizeToolInput(block.name, block.input, cwd)),
        RECALL_JUDGE_WINDOW_LIMITS.toolCallSummaryChars,
      ),
    }));
  return {
    user: user === undefined ? "" : clipRecallJudgeText(userTextOf(user), RECALL_JUDGE_WINDOW_LIMITS.userChars),
    assistant: clipRecallJudgeText(assistantText ?? "", RECALL_JUDGE_WINDOW_LIMITS.assistantChars),
    toolCalls,
  };
};
