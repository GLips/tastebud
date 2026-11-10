/**
 * The recall inspector's answer for some words: a verdict line with its counts, then one table of every item the
 * words reached (sent when picked first, then on request, rejected, not sent, history) with its status, outcome and
 * why. What applies here but didn't match folds away below.
 */
import { Box, Group, Stack, Text, UnstyledButton } from "@mantine/core";
import * as stylex from "@stylexjs/stylex";
import type { CatalogView } from "@tastebud/core/kind-catalog";
import type { DerivationSummary, RecallResult } from "@tastebud/core/record-views";
import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { useKnownPlaces } from "#review/features/review-shell/index.ts";
import { InlineDisclosure } from "#review/shared/ui/inline-disclosure.tsx";
import type { RecallOutcomeTone } from "#review/shared/ui/outcome-chip.tsx";
import { SourceQuote } from "#review/shared/ui/source-quote.tsx";
import { SupportingText } from "#review/shared/ui/supporting-text.tsx";

import { RecallItemRow } from "./recall-item-row.tsx";
import {
  acceptedOutcome,
  exclusionOutcome,
  HISTORY_OUTCOME,
  type RecallOutcome,
  rejectionOutcome,
  UNMATCHED_OUTCOME,
} from "./recall-reasons.ts";

const styles = stylex.create({
  chevron: { transitionProperty: "transform", transitionDuration: "120ms" },
  chevronOpen: { transform: "rotate(90deg)" },
  groupRow: {
    display: "block",
    width: "100%",
    paddingBlock: "8px",
    paddingInline: "6px",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "var(--mantine-color-gray-2)",
  },
});

/** The table's last group, folded by default: what applies where the agent stands but these words missed. */
function UnmatchedGroup({ items }: { items: ReadonlyArray<DerivationSummary> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <UnstyledButton onClick={() => setOpen(!open)} aria-expanded={open} {...stylex.props(styles.groupRow)}>
        <Group gap="2xs">
          <ChevronRight
            size={12}
            color="var(--mantine-color-gray-6)"
            {...stylex.props(styles.chevron, open && styles.chevronOpen)}
          />
          <SupportingText tier="secondary">Apply here, didn't match · {items.length}</SupportingText>
        </Group>
      </UnstyledButton>
      {open && items.map((item) => <RecallItemRow key={item.id} item={item} outcome={UNMATCHED_OUTCOME} />)}
    </>
  );
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

type RecallAnswerRow = { readonly item: DerivationSummary; readonly outcome: RecallOutcome };

// The verdict line's counts, in the Outcome column's own words; a tone with no rows is left out.
const VERDICT_COUNTS: ReadonlyArray<{ tone: RecallOutcomeTone; word: string }> = [
  { tone: "sent", word: "sent when picked" },
  { tone: "on-request", word: "on request" },
  { tone: "told-no", word: "told no on lookup" },
  { tone: "held-back", word: "held back" },
  { tone: "not-sent", word: "not sent" },
];

/**
 * The answer in one line: how many of these items the judge may send here, which is only ever accepted items of an
 * inject kind, then every row's outcome counted in the Outcome column's own words.
 */
function RecallVerdict({
  rows,
  query,
  where,
}: {
  rows: ReadonlyArray<RecallAnswerRow>;
  query: string;
  where: string | undefined;
}) {
  const sendable = rows.filter((row) => row.outcome.tone === "sent").length;
  const counts = VERDICT_COUNTS.map(({ tone, word }) => ({
    word,
    count: rows.filter((row) => row.outcome.tone === tone).length,
  })).filter(({ count }) => count > 0);
  const here = where === undefined ? "" : ` in ${where}`;
  const verdict =
    sendable > 0
      ? `${plural(sendable, "item", "items")} the judge may send${here}`
      : `Nothing about “${query}” is sent to agents${here} unless they ask`;
  return (
    <Group gap="sm" align="baseline">
      <Text fw={600}>{verdict}</Text>
      <SupportingText tier="faint">{counts.map(({ count, word }) => `${count} ${word}`).join(" · ")}</SupportingText>
    </Group>
  );
}

export function RecallCandidateGroups({
  recall,
  catalog,
  appliesUnmatched,
  query,
  where,
}: {
  recall: RecallResult;
  catalog: CatalogView | undefined;
  /** Accepted items that apply here but these words never brought up. */
  appliesUnmatched: ReadonlyArray<DerivationSummary>;
  query: string;
  /** Where the inspector stands, in words; undefined when nowhere in particular. */
  where: string | undefined;
}) {
  const known = useKnownPlaces();
  const accepted = recall.accepted.map((hit) => ({ item: hit, outcome: acceptedOutcome(hit, catalog, known) }));
  const rows: ReadonlyArray<RecallAnswerRow> = [
    ...accepted.filter((row) => row.outcome.tone === "sent"),
    ...accepted.filter((row) => row.outcome.tone !== "sent"),
    ...recall.rejected.map((hit) => ({ item: hit, outcome: rejectionOutcome(hit) })),
    ...recall.excluded.map((hit) => ({ item: hit, outcome: exclusionOutcome(hit, catalog, known) })),
    ...recall.history.map((hit) => ({ item: hit, outcome: HISTORY_OUTCOME })),
  ];
  return (
    <Stack gap="md">
      <RecallVerdict rows={rows} query={query} where={where} />

      {(rows.length > 0 || appliesUnmatched.length > 0) && (
        <Box>
          <RecallItemRow.Head />
          {rows.map(({ item, outcome }) => (
            <RecallItemRow key={item.id} item={item} outcome={outcome} />
          ))}
          {appliesUnmatched.length > 0 && <UnmatchedGroup items={appliesUnmatched} />}
        </Box>
      )}
      {recall.sources.length > 0 && (
        <InlineDisclosure
          label={`${plural(recall.sources.length, "saved quote", "saved quotes")} also match these words`}
        >
          <Stack gap="xxs">
            {recall.sources.map((hit) => (
              <SourceQuote key={hit.source.id} view={hit} owner={catalog?.owner ?? ""} role="plain" showKind />
            ))}
          </Stack>
        </InlineDisclosure>
      )}
    </Stack>
  );
}
