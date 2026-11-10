import { Text } from "@mantine/core";
import type { DerivationView } from "@tastebud/core/record-views";

/**
 * The trigger as one read-only line under an inbox proposal's title. A trigger backfill revision
 * changes nothing else, so it says what the trigger was.
 */
export function DerivationTriggerLine({ view }: { view: DerivationView }) {
  if (view.trigger === undefined) return null;
  const replaced = view.supersedes;
  const change =
    replaced === undefined || replaced.trigger === view.trigger
      ? ""
      : ` (was ${replaced.trigger === undefined ? "none" : `“${replaced.trigger}”`})`;
  return (
    <Text size="sm" c="gray.7">
      Trigger: {view.trigger}
      {change}
    </Text>
  );
}
