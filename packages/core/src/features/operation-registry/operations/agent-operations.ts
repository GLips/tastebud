/** The operations agents reach over the CLI and MCP. */
import { Schema } from "effect";

import { RecallResultSchema, ShowResultSchema } from "#core/domains/record-views/index.ts";
import { ThreadEntryRecordSchema } from "#core/domains/records/index.ts";
import {
  CaptureResultSchema,
  captureSource,
  CaptureSourceInput,
  renderCaptureText,
} from "#core/features/capture/index.server.ts";
import {
  CatchUpStatusInput,
  CatchUpStatusResultSchema,
  readCatchUpStatus,
  RecordCatchUpInput,
  RecordCatchUpResultSchema,
  recordCatchUp,
  renderCatchUpStatusText,
  renderRecordCatchUpText,
} from "#core/features/catch-up/index.server.ts";
import {
  AuditPlacesInput,
  AuditPlacesResultSchema,
  auditTastePlaces,
  renderPlacesText,
} from "#core/features/places-audit/index.server.ts";
import {
  previewTastePlaceRepoint,
  ProposalResultSchema,
  proposeDerivation,
  ProposeDerivationInput,
  proposeDerivationTrigger,
  ProposeTriggerInput,
  renderProposeText,
  renderRepointPreviewText,
  renderRepointText,
  RepointPlaceInput,
  RepointPlaceResultSchema,
  RepointPreviewResultSchema,
  repointTastePlace,
} from "#core/features/proposals/index.server.ts";
import {
  explainRecallEligibility,
  ExplainRecallInput,
  previewRecallJudge,
  judgeRecallForSession,
  readRecallPickLog,
  recallDerivations,
  RecallDeliveryInput,
  RecallDeliveryResultSchema,
  RecallDerivationsInput,
  RecallExplainResultSchema,
  RecallJudgePreviewInput,
  RecallJudgePreviewSchema,
  RecallPickLogInput,
  RecallPickLogResultSchema,
  RecallSessionJudgeInput,
  RecallSessionJudgeResultSchema,
  recordRecallDelivery,
  renderRecallDeliveryText,
  renderRecallExplainText,
  renderRecallJudgePreviewText,
  renderRecallPickLogText,
  renderRecallSessionJudgeText,
  renderRecallText,
} from "#core/features/recall/index.server.ts";
import {
  buildReviewUrl,
  ListRecordsInput,
  ListRecordsResultSchema,
  listTasteRecords,
  renderListText,
  renderShowText,
  ReviewUrlInput,
  ReviewUrlResultSchema,
  ShowRecordInput,
  showTasteRecord,
} from "#core/features/record-browsing/index.server.ts";
import {
  IndexRefreshResultSchema,
  reindexTasteStore,
  renderReindexText,
} from "#core/features/record-store/index.server.ts";
import {
  appendAgentThreadReply,
  renderThreadEntryText,
  ThreadEntryInput,
} from "#core/features/review-threads/index.server.ts";
import {
  readStoreCatalog,
  renderCatalogText,
  StoreCatalogInput,
  StoreCatalogResultSchema,
} from "#core/features/store-catalog/index.server.ts";
import {
  listTranscriptCandidates,
  renderTranscriptCandidatesText,
  TranscriptCandidatesInput,
  TranscriptCandidatesResultSchema,
} from "#core/features/transcript-mining/index.server.ts";

import { declareTasteOperation, NoInput } from "./taste-operation-declaration.ts";

export const AGENT_TASTE_OPERATIONS = {
  catalog: declareTasteOperation({
    name: "catalog",
    audience: "agent",
    kind: "query",
    description:
      "The curator's reference: the kinds this store holds, how to propose each (its prompt), where you are, and the store root. With guide, also how to turn the owner's saved words into proposals.",
    input: StoreCatalogInput,
    output: StoreCatalogResultSchema,
    run: readStoreCatalog,
    renderText: renderCatalogText,
  }),
  capture: declareTasteOperation({
    name: "capture",
    audience: "agent",
    kind: "command",
    description:
      "Save a person's exact words for the owner to review later. Call it only when the owner asks you to remember something or plainly states a lasting rule for how they want work done; don't go looking for things to save. Their words verbatim (never yours) with said_by \"owner\", and enough of what they were reacting to in `before` to keep the meaning. Anyone else is named by account and label.",
    input: CaptureSourceInput,
    output: CaptureResultSchema,
    run: captureSource,
    renderText: renderCaptureText,
  }),
  "transcript-candidates": declareTasteOperation({
    name: "transcript-candidates",
    audience: "agent",
    kind: "query",
    description:
      "Words the owner typed in recent Claude Code sessions, only on request: each message's reference, its exact parts, time, cwd and places, and counts of what was left out. Capture one by passing its reference as `transcript`.",
    input: TranscriptCandidatesInput,
    output: TranscriptCandidatesResultSchema,
    run: listTranscriptCandidates,
    renderText: renderTranscriptCandidatesText,
  }),
  "catch-up": declareTasteOperation({
    name: "catch-up",
    audience: "agent",
    kind: "query",
    description:
      "What a catch-up has to read and weigh: each source kind's last reading and where it ran, the owner's Claude Code messages waiting (cut to the evidence budget, with the read_until to record), and per derived kind the sources not yet weighed. The procedure is in `catalog --guide`.",
    input: CatchUpStatusInput,
    output: CatchUpStatusResultSchema,
    run: readCatchUpStatus,
    renderText: renderCatchUpStatusText,
  }),
  "catch-up-done": declareTasteOperation({
    name: "catch-up-done",
    audience: "agent",
    kind: "command",
    description:
      "Record a finished stretch of a catch-up, after its proposals are in: an origin read in full up to read_through, and the sources weighed. Leave out an origin you couldn't reach, so the next catch-up reads it.",
    input: RecordCatchUpInput,
    output: RecordCatchUpResultSchema,
    run: recordCatchUp,
    renderText: renderRecordCatchUpText,
  }),
  propose: declareTasteOperation({
    name: "propose",
    audience: "agent",
    kind: "command",
    description:
      "Propose a derivation of a kind, citing sources, for the owner to ratify. Refused as a near repeat unless `despite` names every match.",
    input: ProposeDerivationInput,
    output: ProposalResultSchema,
    run: proposeDerivation,
    renderText: renderProposeText,
  }),
  "propose-trigger": declareTasteOperation({
    name: "propose-trigger",
    audience: "agent",
    kind: "command",
    description:
      "The trigger backfill: propose a revision of an accepted belief (or other kind the hook injects) that only adds or changes its trigger, for the owner to ratify.",
    input: ProposeTriggerInput,
    output: ProposalResultSchema,
    run: proposeDerivationTrigger,
    renderText: renderProposeText,
  }),
  recall: declareTasteOperation({
    name: "recall",
    audience: "agent",
    kind: "query",
    description:
      "For debugging and curation, what a search finds here: accepted derivations that apply (what judged recall could send), rejections (not accepted) and matching sources, each explained.",
    input: RecallDerivationsInput,
    output: RecallResultSchema,
    run: recallDerivations,
    renderText: renderRecallText,
  }),
  "recall-explain": declareTasteOperation({
    name: "recall-explain",
    audience: "agent",
    kind: "query",
    description:
      "Why one derivation (by ref, or the closest matches to text) would be injected, recalled or excluded here, by recall's own rules.",
    input: ExplainRecallInput,
    output: RecallExplainResultSchema,
    run: explainRecallEligibility,
    renderText: renderRecallExplainText,
  }),
  list: declareTasteOperation({
    name: "list",
    audience: "agent",
    kind: "query",
    description: "Derivations filtered by kind, status, place, subject or text; sources too with `sources`.",
    input: ListRecordsInput,
    output: ListRecordsResultSchema,
    run: (input) => listTasteRecords(input),
    renderText: renderListText,
  }),
  show: declareTasteOperation({
    name: "show",
    audience: "agent",
    kind: "query",
    description: "One record with its evidence, decisions, thread, reverse links, and proposed and effective scope.",
    input: ShowRecordInput,
    output: ShowResultSchema,
    run: (input) => showTasteRecord(input),
    renderText: renderShowText,
  }),
  "thread-reply": declareTasteOperation({
    name: "thread-reply",
    audience: "agent",
    kind: "command",
    description: "Answer on a derivation's review thread, as yourself.",
    input: ThreadEntryInput,
    output: Schema.Struct({ entry: ThreadEntryRecordSchema }),
    run: appendAgentThreadReply,
    renderText: renderThreadEntryText,
  }),
  "hook-preview": declareTasteOperation({
    name: "hook-preview",
    audience: "agent",
    kind: "query",
    description:
      "Runs the recall judge once on an exchange here and shows its picks, which it would send and why. Touches no session's state.",
    input: RecallJudgePreviewInput,
    output: RecallJudgePreviewSchema,
    run: previewRecallJudge,
    renderText: renderRecallJudgePreviewText,
  }),
  "hook-log": declareTasteOperation({
    name: "hook-log",
    audience: "agent",
    kind: "query",
    description:
      "What the recall judge picked in recent sessions: its read of the next step, each pick's reason and whether it was sent, held back or stale.",
    input: RecallPickLogInput,
    output: RecallPickLogResultSchema,
    run: (input) => readRecallPickLog(input),
    renderText: renderRecallPickLogText,
  }),
  "hook-judge": declareTasteOperation({
    name: "hook-judge",
    audience: "agent",
    kind: "command",
    description:
      "For a live session's harness: runs the recall judge on the session's latest exchange, logs its picks, and prints the block to hand the agent. Picks already sent this context go in `exclude`.",
    input: RecallSessionJudgeInput,
    output: RecallSessionJudgeResultSchema,
    run: judgeRecallForSession,
    renderText: renderRecallSessionJudgeText,
  }),
  "hook-delivery": declareTasteOperation({
    name: "hook-delivery",
    audience: "agent",
    kind: "command",
    description:
      "For a live session's harness: logs whether a `hook judge` run's picks reached the agent or went stale.",
    input: RecallDeliveryInput,
    output: RecallDeliveryResultSchema,
    run: (input) => recordRecallDelivery(input),
    renderText: renderRecallDeliveryText,
  }),
  places: declareTasteOperation({
    name: "places",
    audience: "agent",
    kind: "query",
    description:
      "Places in use with counts, the resolved context, and the scope audit: accepted scope places that cover none of the probes.",
    input: AuditPlacesInput,
    output: AuditPlacesResultSchema,
    run: auditTastePlaces,
    renderText: renderPlacesText,
  }),
  "review-url": declareTasteOperation({
    name: "review-url",
    audience: "agent",
    kind: "query",
    description: "A link to the review UI, or to one record in it, to hand the owner.",
    input: ReviewUrlInput,
    output: ReviewUrlResultSchema,
    run: (input) => buildReviewUrl(input),
    renderText: (result) => result.url,
  }),
  repoint: declareTasteOperation({
    name: "repoint",
    audience: "agent",
    kind: "command",
    description:
      "Propose revisions replacing exact place `from` with `to` on accepted derivations. Proposes only; the owner ratifies.",
    input: RepointPlaceInput,
    output: RepointPlaceResultSchema,
    run: (input) => repointTastePlace(input),
    renderText: renderRepointText,
  }),
  "repoint-preview": declareTasteOperation({
    name: "repoint-preview",
    audience: "agent",
    kind: "query",
    description:
      "What `repoint` would propose for exact place `from` → `to`: each revision and the places it keeps, what is already pending, and what is blocked. Writes nothing.",
    input: RepointPlaceInput,
    output: RepointPreviewResultSchema,
    run: (input) => previewTastePlaceRepoint(input),
    renderText: renderRepointPreviewText,
  }),
  reindex: declareTasteOperation({
    name: "reindex",
    audience: "agent",
    kind: "command",
    description: "Rebuild the disposable .index/ from the record files.",
    input: NoInput,
    output: IndexRefreshResultSchema,
    run: () => reindexTasteStore,
    renderText: renderReindexText,
  }),
} as const;
