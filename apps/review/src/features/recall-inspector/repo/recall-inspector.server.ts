import type { TasteOperationInput } from "@tastebud/core/operations";

import { runReviewOperation } from "#review/infrastructure/tastebud-core.server.ts";

export const readRecallInspection = (input: TasteOperationInput<"recall">) => runReviewOperation("recall", input);

export const readRecallExplanation = (input: TasteOperationInput<"recall-explain">) =>
  runReviewOperation("recall-explain", input);

/** The judge's recent picks; reading the log never runs the judge. */
export const readRecallPickLog = (input: TasteOperationInput<"hook-log">) => runReviewOperation("hook-log", input);
