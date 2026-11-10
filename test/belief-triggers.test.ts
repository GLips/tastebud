import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { TasteCaller } from "@tastebud/core/taste-caller";

import {
  callerFor,
  captureOwnerWords,
  demoConfigText,
  failOperation,
  makeGitRepo,
  makeTestStore,
  runOperation,
} from "./support.ts";

const reviewer: TasteCaller = { via: "review", context: { places: [], origin: "unknown" } };

const makeWorld = async () => {
  const root = await makeTestStore(demoConfigText(`"git"`));
  const caller = await callerFor(root, { cwd: makeGitRepo("git@github.com:acme/web.git") });
  return { root, caller };
};

describe("belief triggers", () => {
  test("a proposal's trigger is written to its file and comes back on every read", async () => {
    const { root, caller } = await makeWorld();
    const memory = await captureOwnerWords(root, caller, "Never write a migration without a down step.");
    const proposed = await runOperation(
      root,
      "propose",
      {
        kind: "belief",
        statement: "Every migration has a down step",
        trigger: "before writing a database migration",
        supports: [memory],
      },
      caller,
    );
    expect(proposed.derivation.trigger).toBe("before writing a database migration");
    expect(readFileSync(join(root, proposed.path), "utf8")).toContain("trigger: before writing a database migration");
    const listed = await runOperation(root, "list", { kind: ["belief"] }, caller);
    expect(listed.derivations.map((row) => row.trigger)).toEqual(["before writing a database migration"]);

    // Only the judge reads triggers, and it sees inject kinds alone.
    const quote = await captureOwnerWords(root, caller, "Buyers want one-field checkout.", "call-quote");
    const refused = await failOperation(
      root,
      "propose",
      { kind: "idea", statement: "Try a one-field checkout", trigger: "when touching checkout", supports: [quote] },
      caller,
    );
    expect(refused._tag).toBe("InvalidTasteInput");
  });

  test("the owner's trigger at accept governs, survives a scope move, and can be edited in place", async () => {
    const { root, caller } = await makeWorld();
    const memory = await captureOwnerWords(root, caller, "Keep pull requests small.");
    const { derivation } = await runOperation(
      root,
      "propose",
      { kind: "belief", statement: "Keep pull requests small", trigger: "when opening a PR", supports: [memory] },
      caller,
    );
    const accepted = await runOperation(
      root,
      "decide",
      { ref: derivation.id, outcome: "accept", trigger: "before splitting work into commits" },
      reviewer,
    );
    expect(accepted.derivation.trigger).toBe("before splitting work into commits");
    expect(accepted.derivation.derivation.trigger).toBe("when opening a PR");

    // Moving the scope names no trigger, and keeps the owner's.
    const moved = await runOperation(
      root,
      "decide",
      { ref: derivation.id, outcome: "accept", scope: "global" },
      reviewer,
    );
    expect(moved.derivation.trigger).toBe("before splitting work into commits");

    // A trigger-only edit keeps the scope it applies in.
    const edited = await runOperation(
      root,
      "decide",
      { ref: derivation.id, outcome: "accept", scope: "global", trigger: "when planning a change" },
      reviewer,
    );
    expect([edited.derivation.trigger, edited.derivation.effectiveScope]).toEqual([
      "when planning a change",
      { scope: "global" },
    ]);
    const unchanged = await failOperation(
      root,
      "decide",
      { ref: derivation.id, outcome: "accept", scope: "global", trigger: "when planning a change" },
      reviewer,
    );
    expect(unchanged._tag).toBe("DecisionNotAllowed");
  });

  test("the backfill proposes a revision changing only the trigger, which governs once the owner accepts it", async () => {
    const { root, caller } = await makeWorld();
    const memory = await captureOwnerWords(root, caller, "Named exports only.");
    const { derivation: original } = await runOperation(
      root,
      "propose",
      { kind: "belief", statement: "Use named exports only", supports: [memory], reasoning: "They said so." },
      caller,
    );
    await runOperation(root, "decide", { ref: original.id, outcome: "accept", scope: "global" }, reviewer);

    const { derivation: revision } = await runOperation(
      root,
      "propose-trigger",
      { ref: original.id, trigger: "when adding or changing an export" },
      caller,
    );
    expect(revision).toMatchObject({
      statement: original.statement,
      trigger: "when adding or changing an export",
      status: "pending",
      effectiveScope: { scope: "global" },
      derivation: { supersedes: original.id, supports: [memory] },
    });
    // A second one for the same belief is a near repeat of the first.
    const twice = await failOperation(root, "propose-trigger", { ref: original.id, trigger: "when exporting" }, caller);
    expect(twice._tag).toBe("NearRepeat");

    await runOperation(root, "decide", { ref: revision.id, outcome: "accept" }, reviewer);
    const shown = await runOperation(root, "show", { ref: original.id }, caller);
    expect(shown.derivation?.status).toBe("superseded");
  });
});
