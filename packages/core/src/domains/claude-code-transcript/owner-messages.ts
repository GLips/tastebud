/**
 * Telling the owner's own messages apart from everything else Claude Code records as `user`: tool
 * results, skill bodies, compaction summaries, notifications and other agents' messages.
 */
import {
  isQueuedCommandRecord,
  isToolResultBlock,
  textOfBlock,
  type TranscriptRecord,
  type UserRecord,
} from "./transcript-records.ts";

/**
 * Turn origins Claude Code gives prompts nobody typed: another agent's message, a notification, a
 * harness prompt, a resume after a usage limit. Any other origin is the owner, whether typed (`human`),
 * sent through the SDK or `claude -p` (`sdk`), or set up to recur (`scheduled`).
 */
const NOT_OWNER_TURN_ORIGINS = new Set(["peer", "task_notification", "system", "auto_continuation"]);

/** User-role text Claude Code writes itself: command output, task notifications, interruptions. */
const HARNESS_TEXT_PREFIXES = ["<local-command-", "<task-notification>", "[Request interrupted"];

const contentTextOf = (content: UserRecord["message"]["content"]): string =>
  typeof content === "string"
    ? content
    : content
        .map(textOfBlock)
        .filter((text) => text !== undefined)
        .join("\n");

const userTextOf = (record: UserRecord): string => contentTextOf(record.message.content);

/**
 * Something the owner sent, as opposed to a tool result, a skill body, a compaction summary or a
 * notification, all of which Claude Code also records as `user`.
 */
const isRealUserMessage = (record: TranscriptRecord): record is UserRecord => {
  if (record.type !== "user") return false;
  if (record.isSidechain === true || record.isMeta === true || record.isCompactSummary === true) return false;
  if (record.promptSource === "system" || NOT_OWNER_TURN_ORIGINS.has(record.turnOrigin ?? "")) return false;
  if (typeof record.message.content !== "string" && record.message.content.some(isToolResultBlock)) return false;
  const text = userTextOf(record).trimStart();
  return !HARNESS_TEXT_PREFIXES.some((prefix) => text.startsWith(prefix));
};

/**
 * What the owner said in `record`, or undefined when it is no message of theirs. Besides a turn of
 * their own, that is a message typed while the agent worked and delivered inside the running turn,
 * which Claude Code records as a `queued_command` attachment.
 */
export const ownerMessageTextOf = (record: TranscriptRecord): string | undefined => {
  if (isRealUserMessage(record)) return userTextOf(record);
  if (!isQueuedCommandRecord(record) || record.isSidechain === true) return undefined;
  const { attachment } = record;
  const isOwners =
    attachment.isMeta !== true &&
    attachment.commandMode === "prompt" &&
    attachment.origin?.kind === "human" &&
    attachment.humanTurn !== false;
  return isOwners ? contentTextOf(attachment.prompt) : undefined;
};
