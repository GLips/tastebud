/**
 * The derivation page's decision state: the scope draft, which panel is open, and the decisions
 * themselves. The owner can change their mind from any status
 * but superseded; `decisionInvalidReason` in core is the rule.
 */
import { isCompleteScope, isSameScope, type ScopeDraft } from "@tastebud/core/places";
import type { DerivationView } from "@tastebud/core/record-views";
import { useEffect, useRef, useState } from "react";

import { scopeOverrideOf } from "./scope-draft.ts";
import { useReviewDecision } from "./use-review-decision.ts";

type DerivationReviewMode = "idle" | "rejecting" | "previewing";

const DECISION_SETTLE_MS = 400;

/** Whether any decision is open to the owner: not on a superseded one (its revision governs) or a retired kind. */
export const canDecideDerivation = (view: DerivationView): boolean => !view.retired && view.status !== "superseded";

export function useDerivationReview(view: DerivationView) {
  const lastAccept = view.decisions.findLast((entry) => entry.outcome === "accept");
  const decision = useReviewDecision(view.id, { ...view, acknowledges: lastAccept?.acknowledges });
  const [mode, setMode] = useState<DerivationReviewMode>("idle");
  const [draft, setDraft] = useState<ScopeDraft | undefined>(undefined);
  // Kept here, not in the form, so closing the reject box keeps what was typed.
  const [rejectDraft, setRejectDraft] = useState("");
  // The picker's list, held here so the S key can open it and the page's Esc can wait for it.
  const [pickerOpen, setPickerOpen] = useState(false);
  const undoable = decision.canUndo ? decision.undoable : undefined;
  /*
   * A decision swaps the buttons under the cursor (Accept becomes Retract), so a double-click's second
   * click would make a different decision. Clicks and keys just after a decision settles are dropped;
   * a repeat while it is in flight is dropped by `useReviewDecision`.
   */
  const settledAt = useRef(0);
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !decision.pending) settledAt.current = Date.now();
    wasPending.current = decision.pending;
  }, [decision.pending]);
  const steady =
    <Args extends ReadonlyArray<unknown>>(act: (...args: Args) => void) =>
    (...args: Args) => {
      if (Date.now() - settledAt.current >= DECISION_SETTLE_MS) act(...args);
    };
  // Pending: the draft amends the proposed scope. Decided: it starts from where it applies, or applied.
  const baseScope = view.status === "pending" ? view.proposedScope : view.effectiveScope;
  const shownScope = draft ?? baseScope;
  const changeDraft = (next: ScopeDraft | undefined) => {
    setDraft(next === undefined || isSameScope(baseScope, next) ? undefined : next);
  };
  // The trigger the next accept sets; undefined keeps the one in effect. Core has no way to clear one.
  const [triggerDraft, setTriggerDraft] = useState<string | undefined>(undefined);
  const changeTriggerDraft = (next: string | undefined) => {
    const trimmed = next?.replace(/\s+/g, " ").trim();
    setTriggerDraft(trimmed === undefined || trimmed === "" || trimmed === view.trigger ? undefined : trimmed);
  };
  /**
   * Sends the accept. The server runs the near-repeat check, so an accept lands in one click when
   * nothing overlaps, whatever the scope edit, and opens the preview when something does.
   */
  const accept = async (acknowledges: ReadonlyArray<string>) => {
    // The decision's scope is always against the proposed one: no override means "as proposed".
    const outcome = await decision.decide({
      outcome: "accept",
      ...scopeOverrideOf(view.proposedScope, shownScope),
      acknowledges,
      ...(triggerDraft !== undefined && { trigger: triggerDraft }),
    });
    if (outcome.ok) {
      setMode("idle");
      changeDraft(undefined);
      setTriggerDraft(undefined);
    } else if (outcome.failure.tag === "WideningNeedsAcknowledgement") setMode("previewing");
  };
  const startAccept = () => {
    if (!isCompleteScope(shownScope)) return;
    setPickerOpen(false);
    // Believing again after a retract weighs again what the last accept weighed, without asking twice.
    void accept(view.status === "retracted" ? (lastAccept?.acknowledges ?? []) : []);
  };
  /** An undo that lands on a new near repeat opens the preview to acknowledge it, like any accept. */
  const undo = async () => {
    if (undoable === undefined) return;
    const outcome = await decision.undo();
    if (outcome !== undefined && !outcome.ok && outcome.failure.tag === "WideningNeedsAcknowledgement")
      setMode("previewing");
  };
  const reject = async (reason: string) => {
    if (decision.pending) return;
    const outcome = await decision.decide({ outcome: "reject", reason });
    if (outcome.ok) {
      setMode("idle");
      setRejectDraft("");
    }
  };
  const reopen = () => {
    changeDraft(undefined);
    setTriggerDraft(undefined);
    void decision.decide({ outcome: "reopen" });
  };
  return {
    view,
    mode,
    setMode,
    decision,
    draft,
    changeDraft,
    baseScope,
    shownScope,
    triggerDraft,
    changeTriggerDraft,
    /** An unsaved scope or trigger: on an accepted one, the accept verb becomes Save. */
    edited: draft !== undefined || triggerDraft !== undefined,
    accept,
    startAccept: steady(startAccept),
    undoable,
    undo: steady(() => void undo()),
    reject,
    reopen: steady(reopen),
    retract: steady(() => void decision.decide({ outcome: "retract" })),
    startReject: steady(() => setMode("rejecting")),
    /** A new reject on a rejected one, starting from the reason on record. */
    editReason: steady(() => {
      setRejectDraft(view.reason ?? "");
      setMode("rejecting");
    }),
    rejectDraft,
    setRejectDraft,
    openPicker: () => setPickerOpen(true),
    pickerOpen,
    setPickerOpen,
  };
}

export type DerivationReview = ReturnType<typeof useDerivationReview>;
