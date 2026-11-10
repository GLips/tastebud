import { RECALL_JUDGE_PICK_THRESHOLD, type RecallJudgePick } from "./recall-judge-contract.ts";

const CLIP_GAP = " […] ";

/**
 * Trims and clips `text` to at most `limit` characters, keeping both ends: 35% from the start and the
 * rest from the end, where an agent's turn usually states its conclusion. The eval's clip overshot by
 * the gap marker's length; this one fits the window schema's limits.
 */
export const clipRecallJudgeText = (text: string, limit: number): string => {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  const kept = limit - CLIP_GAP.length;
  const head = Math.floor(kept * 0.35);
  return `${trimmed.slice(0, head)}${CLIP_GAP}${trimmed.slice(trimmed.length - (kept - head))}`;
};

/** The picks that clear the threshold, most confident first. Results keep the rest for the log. */
export const recallJudgePicksToDeliver = (picks: ReadonlyArray<RecallJudgePick>): ReadonlyArray<RecallJudgePick> =>
  picks
    .filter((pick) => pick.confidence >= RECALL_JUDGE_PICK_THRESHOLD)
    .toSorted((left, right) => right.confidence - left.confidence);
