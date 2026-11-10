/**
 * Text for recall, recall-explain, the judge preview and the pick log. Section names come from kind
 * labels, not hardcoded nouns.
 */
import { formatScopeLabel } from "#core/domains/places/index.ts";
import type { RecallJudgeUsage } from "#core/domains/recall-judge/index.ts";
import type { RecallLoggedPick } from "#core/domains/recall-session/index.ts";
import { day, formatContextLine, formatSourceLine, indent, quoted, section } from "#core/domains/record-text/index.ts";
import type { ExcludedRecallHit, RecallHit, RecallResult } from "#core/domains/record-views/index.ts";

import type { RecallExplainItem, RecallExplainResult } from "./recall-explain.ts";
import type { RecallJudgePreview } from "./recall-judge-preview.ts";
import type { RecallPickLogEntry, RecallPickLogResult } from "./recall-pick-log.ts";
import type { RecallDeliveryResult, RecallSessionJudgeResult } from "./recall-session-judge.ts";

const explain = (hit: RecallHit) =>
  `${hit.explanation.policy}, matched ${hit.explanation.matchedPlace}${hit.explanation.score === 0 ? "" : `, score ${hit.explanation.score.toFixed(2)}`}`;

const formatHit = (hit: RecallHit, withSources: boolean) =>
  [
    `- ${hit.statement}  {${formatScopeLabel(hit.effectiveScope)}}  (${hit.kindLabel}; ${explain(hit)})  [${hit.id}]`,
    ...(withSources ? hit.sources.map((source) => indent(formatSourceLine(source))) : []),
  ].join("\n");

const formatRejection = (hit: RecallHit) =>
  `- ${quoted(hit.statement)}  {${formatScopeLabel(hit.effectiveScope)}}  (${hit.kindLabel})  [${hit.id}]\n` +
  `    rejected ${day(hit.decidedAt)}: ${hit.reason ?? "(no reason recorded)"}`;

const EXCLUSION_WORDING: Record<ExcludedRecallHit["exclusion"], string> = {
  "out-of-scope": "out of scope here",
  "never-policy": "its kind is never recalled",
  pending: "pending, not yet decided",
  "history-not-requested": "superseded or retracted (pass history)",
  "kind-not-selected": "kind not selected",
  "retired-kind": "retired kind",
};

export const renderRecallText = (result: RecallResult) =>
  [
    formatContextLine(result.context),
    section(
      "Accepted",
      result.accepted.map((hit) => formatHit(hit, true)),
    ),
    section("Not accepted (rejected; don't act on these, and don't invert them)", result.rejected.map(formatRejection)),
    section(
      "Sources (raw words, evidence not rules)",
      result.sources.map((hit) => `- ${formatSourceLine(hit).replace("\n", "\n  ")}`),
    ),
    ...(result.history.length === 0
      ? []
      : [
          section(
            "History",
            result.history.map((hit) => `${formatHit(hit, false)} (${hit.status})`),
          ),
        ]),
    ...(result.excluded.length === 0
      ? []
      : [
          section(
            "Close but excluded",
            result.excluded.map(
              (hit) =>
                `- ${quoted(hit.statement)} (${hit.kindLabel}): ${EXCLUSION_WORDING[hit.exclusion]}  [${hit.id}]`,
            ),
          ),
        ]),
  ].join("\n\n");

const RECALL_EXPLAIN_OUTCOME_WORDING: Record<RecallExplainItem["outcome"], string> = {
  injected: "sent to the agent when the recall judge picks it, and recall returns it when the words match",
  recalled: "recall returns it when the words match; the recall judge never sees it here",
  excluded: "never reaches an agent here",
};

const formatRecallExplainItem = (item: RecallExplainItem) =>
  [
    `- ${quoted(item.statement)}  {${formatScopeLabel(item.effectiveScope)}}  (${item.kindLabel}, ${item.status})  [${item.id}]`,
    `    ${RECALL_EXPLAIN_OUTCOME_WORDING[item.outcome]}`,
    item.outcome === "excluded"
      ? `    excluded: ${EXCLUSION_WORDING[item.exclusion]}`
      : `    ${item.section} section; ${item.explanation.policy}, matched ${item.explanation.matchedPlace}`,
  ].join("\n");

export const renderRecallExplainText = (result: RecallExplainResult) =>
  [
    formatContextLine(result.context),
    result.items.length === 0 ? "(no derivation matches)" : result.items.map(formatRecallExplainItem).join("\n"),
  ].join("\n");

const confidence = (value: number) => value.toFixed(2);

const formatUsage = (usage: RecallJudgeUsage) =>
  `${(usage.durationMs / 1000).toFixed(1)} s, ${usage.inputTokens} in / ${usage.outputTokens} out tokens, $${usage.costUsd.toFixed(4)} list price`;

const PREVIEW_PICK_WORDING = {
  "would-deliver": "would be sent",
  "below-threshold": "below the threshold",
  "output-budget": "past the output budget",
} as const;

const formatPreviewPick = (pick: NonNullable<RecallJudgePreview["judged"]>["picks"][number]) =>
  [
    `- ${quoted(pick.statement)} ${confidence(pick.confidence)}, ${PREVIEW_PICK_WORDING[pick.outcome]}  [${pick.id}]`,
    `    ${pick.reason}`,
  ].join("\n");

export const renderRecallJudgePreviewText = (preview: RecallJudgePreview) => {
  const judged = preview.judged;
  if (judged === undefined)
    return [
      formatContextLine(preview.context),
      "",
      preview.context.origin === "unknown"
        ? "(no judge ran: the context is unknown, so nothing is sent here)"
        : "(no judge ran: no accepted belief of an inject kind applies here)",
    ].join("\n");
  return [
    formatContextLine(preview.context),
    `Judged ${preview.beliefs.length} beliefs (${formatUsage(judged.usage)})`,
    `Next step: ${judged.nextStep}`,
    "",
    section("Picks", judged.picks.map(formatPreviewPick), "(none: the judge would send nothing)"),
  ].join("\n");
};

const LOGGED_PICK_WORDING = {
  waiting: "not sent: no tool call or prompt came to carry it",
  delivered: "sent",
  stale: "stale, the context was compacted first",
  "below-threshold": "below the threshold",
  "output-budget": "past the output budget",
} as const;

const formatLoggedPick = (pick: RecallLoggedPick, statements: RecallPickLogResult["statements"]) => {
  const outcome = pick.outcome === "discarded" ? (pick.discardedBecause ?? "below-threshold") : pick.outcome;
  const statement = statements[pick.id];
  return [
    `  - ${statement === undefined ? "(no longer in the store)" : quoted(statement)} ${confidence(pick.confidence)}, ${LOGGED_PICK_WORDING[outcome]}  [${pick.id}]`,
    `      ${pick.reason}`,
  ].join("\n");
};

const formatPickLogEntry = (
  { sessionId, record }: RecallPickLogEntry,
  statements: RecallPickLogResult["statements"],
) => {
  const head = `${record.at}  session ${sessionId}, on ${record.trigger === "prompt" ? "the prompt" : "the tool calls"}`;
  if (record.type === "judge-failed") return `${head}\n  judge failed: ${record.message}`;
  return [
    head,
    `  next step: ${record.nextStep} (${formatUsage(record.usage)})`,
    ...(record.picks.length === 0 ? ["  (no picks)"] : record.picks.map((pick) => formatLoggedPick(pick, statements))),
  ].join("\n");
};

export const renderRecallSessionJudgeText = (result: RecallSessionJudgeResult) =>
  result.injection ?? "(nothing to send)";

export const renderRecallDeliveryText = (result: RecallDeliveryResult) =>
  `Logged run ${result.request} as ${result.outcome}.`;

export const renderRecallPickLogText = (result: RecallPickLogResult) =>
  [
    result.entries.length === 0
      ? "(no judge has run yet)"
      : result.entries.map((entry) => formatPickLogEntry(entry, result.statements)).join("\n\n"),
    ...(result.unreadLines === 0 ? [] : [`(${result.unreadLines} lines couldn't be read)`]),
  ].join("\n\n");
