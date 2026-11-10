/**
 * The Trigger property of a kind the hook injects: the moment the recall judge hands it to an agent.
 * While it can be decided, Edit opens a one-line field whose value rides on the next accept (Save on
 * an accepted one), like the scope draft. Core can replace a trigger but never clear one.
 */
import { Anchor, Group, Stack, Text, TextInput } from "@mantine/core";
import { useRef, useState } from "react";

import { canDecideDerivation, type DerivationReview } from "./use-derivation-review.ts";

const NO_TRIGGER = "None: agents get it when the statement itself fits";

function TriggerEditor({ initial, onDone }: { initial: string; onDone: (value: string | undefined) => void }) {
  const [value, setValue] = useState(initial);
  // Enter or Esc closes the field, and the blur that follows must not finish it a second time.
  const finished = useRef(false);
  const finish = (result: string | undefined) => {
    if (finished.current) return;
    finished.current = true;
    onDone(result);
  };
  return (
    <TextInput
      size="xs"
      autoFocus
      aria-label="Trigger"
      placeholder="when / before / after …"
      value={value}
      onChange={(event) => setValue(event.currentTarget.value)}
      onBlur={() => finish(value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") finish(value);
        if (event.key === "Escape") finish(undefined);
      }}
    />
  );
}

export function DerivationTriggerProperty({ review }: { review: DerivationReview }) {
  const { view, triggerDraft } = review;
  const [editing, setEditing] = useState(false);
  const shown = triggerDraft ?? view.trigger;
  const proposed = view.derivation.trigger;
  const locked = review.mode !== "idle" || review.decision.pending;
  if (editing)
    return (
      <TriggerEditor
        initial={shown ?? ""}
        onDone={(value) => {
          setEditing(false);
          if (value !== undefined) review.changeTriggerDraft(value);
        }}
      />
    );
  return (
    <Stack gap="2xs" align="flex-start">
      {shown === undefined ? (
        <Text size="sm" c="dimmed">
          {NO_TRIGGER}
        </Text>
      ) : (
        <Text size="sm">{shown}</Text>
      )}
      {proposed !== undefined && shown !== proposed && (
        <Text size="xs" c="dimmed">
          Proposed: {proposed}
        </Text>
      )}
      {canDecideDerivation(view) && !locked && (
        <Group gap="xs">
          <Anchor component="button" size="xs" onClick={() => setEditing(true)}>
            Edit
          </Anchor>
          {triggerDraft !== undefined && (
            <Anchor component="button" size="xs" onClick={() => review.changeTriggerDraft(undefined)}>
              Restore
            </Anchor>
          )}
        </Group>
      )}
    </Stack>
  );
}
