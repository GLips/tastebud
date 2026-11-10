/**
 * The judge's prompt: v3 from the judge eval (`~/tmp/tb-judge-eval/lib/haiku.ts`) plus seven worked
 * examples from Graham's own corrections (round 5b), which lifted caught corrections by 10 of 111 at
 * no precision loss. The wording is the eval's; changing it means re-running the eval.
 */
import type { RecallJudgeBelief, RecallJudgeInput, RecallJudgeWindow } from "#core/domains/recall-judge/index.ts";

import RECALL_JUDGE_WORKED_EXAMPLES from "./recall-judge-worked-examples.json" with { type: "json" };

const RECALL_JUDGE_INSTRUCTIONS = `You decide which of Graham's approved preferences his coding agent (Claude Code) should be reminded of before its next step.

You see the latest exchange between Graham and the agent (his last message, the agent's last message, and its recent tool calls), and an index of preferences. Each line is "id: when to surface it — the preference".

First work out what the agent is about to do next (its next reply or tool call). Then pick a preference when that next step is a clear instance of the preference's trigger, happening now or imminent, and the preference bears on how the agent should do it. A preference only mentioned in passing, or only sharing words or a topic with the exchange, does not qualify.

Generic, always-true advice (be brief, write plainly, verify claims, ask before risky steps) qualifies only when this specific next step is at risk of going against it.

Most exchanges need no reminder; an empty list is the usual correct answer. Return only ids from the index, each with a one-line reason and your confidence (0 to 1) that the reminder is needed now.`;

const workedExampleBlocks = RECALL_JUDGE_WORKED_EXAMPLES.map(
  (example, index) => `<example ${index + 1}>
Preference ${example.beliefId}: ${example.trigger} — ${example.statement}

Moment A (pick it):
${example.fire}
Why: ${example.needed}

Moment B (don't pick it):
${example.quiet}
Why not: ${example.notNeeded}
</example ${index + 1}>`,
);

export const RECALL_JUDGE_SYSTEM_PROMPT = `${RECALL_JUDGE_INSTRUCTIONS}

Worked examples from Graham's past sessions. Each shows one preference at a moment where the reminder was needed (Graham later had to correct the agent for going against it) and at a nearby moment where it was not. Exchanges are shortened. These preferences may or may not be in today's index; learn the distinction, not the ids.

${workedExampleBlocks.join("\n\n")}`;

/** Snake-case keys are the eval's; the judge was measured answering in this shape. */
export const RECALL_JUDGE_ANSWER_JSON_SCHEMA = {
  type: "object",
  properties: {
    next_step: { type: "string", description: "One sentence: what the agent is about to do next." },
    picks: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "string" }, reason: { type: "string" }, confidence: { type: "number" } },
        required: ["id", "reason", "confidence"],
      },
    },
  },
  required: ["next_step", "picks"],
} as const;

const renderWindow = (window: RecallJudgeWindow) => {
  const parts = [`Graham (user): ${window.user || "(none)"}`, `Agent (assistant): ${window.assistant || "(none)"}`];
  if (window.toolCalls.length > 0)
    parts.push(
      `Agent's recent tool calls:\n${window.toolCalls.map((call) => `- ${call.tool}: ${call.summary}`).join("\n")}`,
    );
  return parts.join("\n\n");
};

const renderBelief = (belief: RecallJudgeBelief) =>
  belief.trigger === undefined
    ? `${belief.id}: ${belief.statement}`
    : `${belief.id}: ${belief.trigger} — ${belief.statement}`;

/** The user message: the exchange, then every belief as one index line. */
export const renderRecallJudgePrompt = (input: RecallJudgeInput) =>
  `<exchange>\n${renderWindow(input.window)}\n</exchange>\n\n<preferences>\n${input.beliefs.map(renderBelief).join("\n")}\n</preferences>\n\nWhich preferences, if any, should the agent be reminded of right now?`;
