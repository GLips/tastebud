/**
 * The recall judge's recent runs, read from the pick log: what it took the agent's next step to be, each pick
 * with its confidence and reason, and whether it was sent, held back or went stale. Reading never runs the judge.
 */
import { Group, Stack, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import type { RecallPickLogEntry, RecallPickLogResult } from "@tastebud/core/recall";
import type { RecallLoggedPick } from "@tastebud/core/recall-session";

import { formatReviewTime } from "#review/shared/format.ts";
import { ListSectionHeader } from "#review/shared/ui/list-section-header.tsx";
import { LoadedQueryContent } from "#review/shared/ui/loaded-query-content.tsx";
import { RecallOutcomeChip } from "#review/shared/ui/outcome-chip.tsx";
import { AnchorLink } from "#review/shared/ui/router-links.tsx";
import { SupportingText } from "#review/shared/ui/supporting-text.tsx";

import { recallPickLogQuery } from "./recall-queries.ts";
import { loggedPickOutcome } from "./recall-reasons.ts";

function LoggedPick({ pick, statement }: { pick: RecallLoggedPick; statement: string | undefined }) {
  const outcome = loggedPickOutcome(pick);
  return (
    <Stack gap="3xs">
      <Group gap="xs" wrap="nowrap" align="baseline">
        <RecallOutcomeChip outcome={outcome.tone}>{outcome.label}</RecallOutcomeChip>
        <SupportingText tier="faint">{pick.confidence.toFixed(2)}</SupportingText>
        {statement === undefined ? (
          <SupportingText tier="secondary">A belief no longer in the store</SupportingText>
        ) : (
          <AnchorLink to="/derivations/$id" params={{ id: pick.id }} c="inherit" size="sm" underline="hover">
            {statement}
          </AnchorLink>
        )}
      </Group>
      <SupportingText tier="secondary">
        {pick.reason}
        {outcome.why === undefined ? "" : ` · ${outcome.why}`}
      </SupportingText>
    </Stack>
  );
}

function JudgeRun({ entry, statements }: { entry: RecallPickLogEntry; statements: RecallPickLogResult["statements"] }) {
  const { record } = entry;
  const when = `${formatReviewTime(record.at)} · session ${entry.sessionId.slice(0, 8)} · on ${record.trigger === "prompt" ? "the prompt" : "the tool calls"}`;
  return (
    <Stack gap="2xs">
      <SupportingText tier="faint">{when}</SupportingText>
      {record.type === "judge-failed" ? (
        <Text size="sm" c="red">
          {record.message}
        </Text>
      ) : (
        <>
          <Text size="sm">Next: {record.nextStep}</Text>
          {record.picks.length === 0 ? (
            <SupportingText tier="secondary">Nothing picked</SupportingText>
          ) : (
            record.picks.map((pick) => <LoggedPick key={pick.id} pick={pick} statement={statements[pick.id]} />)
          )}
        </>
      )}
    </Stack>
  );
}

export function RecallPickLogPanel() {
  const log = useQuery(recallPickLogQuery());
  return (
    <Stack gap="2xs">
      <ListSectionHeader title="Judged lately" count={log.data?.entries.length} frame={{ kind: "heading" }} />
      <LoadedQueryContent query={log}>
        {(result) =>
          result.entries.length === 0 ? (
            <SupportingText tier="secondary">
              The recall judge hasn't run yet. It runs in the background after each of your messages and every tenth
              tool call.
            </SupportingText>
          ) : (
            <Stack gap="md">
              {result.entries.map((entry) => (
                <JudgeRun
                  key={`${entry.sessionId}:${entry.record.requestId}:${entry.record.type}`}
                  entry={entry}
                  statements={result.statements}
                />
              ))}
            </Stack>
          )
        }
      </LoadedQueryContent>
    </Stack>
  );
}
