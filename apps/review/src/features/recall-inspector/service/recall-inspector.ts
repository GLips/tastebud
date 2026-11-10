import type { TasteOperationInput } from "@tastebud/core/operations";

import { readRecallExplanation, readRecallInspection, readRecallPickLog } from "../repo/recall-inspector.server.ts";

/** What recall finds for these words, standing where the inspector says. */
export const loadRecallInspection = (input: TasteOperationInput<"recall">) => readRecallInspection(input);

/** Why one derivation (by ref, or the closest text matches) would be injected, recalled or excluded there. */
export const loadRecallExplanation = (input: TasteOperationInput<"recall-explain">) => readRecallExplanation(input);

export const loadRecallPickLog = (input: TasteOperationInput<"hook-log">) => readRecallPickLog(input);
