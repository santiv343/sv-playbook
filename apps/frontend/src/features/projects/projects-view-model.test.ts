import type {
  IntentConflictProblem,
  IntentVersion,
} from "@sv-playbook/contracts/projects";
import { describe, expect, it } from "vitest";

import type { AmendIntentResult, ListProjectsResult } from "./projects-api.js";
import {
  applyAmendResult,
  createIntentEditorState,
  deriveProjectsView,
  diffIntentPayloads,
  draftFromPayload,
  expectedVersionFor,
  payloadFromDraft,
  rebaseIntentEditor,
} from "./projects-view-model.js";

// View-model tests for the projects feature (PKG-021). The core AC5
// guarantee lives here and is pure: a conflict NEVER drops the human draft.

const INTENT_V1: IntentVersion = {
  projectId: "11111111-1111-4111-8111-111111111111",
  version: 1,
  parentVersion: null,
  authorSessionId: "22222222-2222-4222-8222-222222222222",
  digest: "a".repeat(64),
  reason: "Project created",
  payload: { goal: "Ship the S0 slice", context: "local-first" },
  createdAt: "2026-07-25T12:00:00.000Z",
};

const INTENT_V2: IntentVersion = {
  ...INTENT_V1,
  version: 2,
  parentVersion: 1,
  digest: "b".repeat(64),
  payload: { goal: "v2 goal", context: "local-first" },
};

const CONFLICT: IntentConflictProblem = {
  type: "urn:sv-playbook:problem:intent-version-conflict",
  title: "Intent version conflict",
  status: 409,
  currentVersion: 2,
  currentDigest: "b".repeat(64),
  currentPayload: { goal: "v2 goal", context: "local-first" },
  recoveryHint:
    "Refetch and retry with expectedVersion set to the current version.",
};

describe("deriveProjectsView", () => {
  const state = (data?: ListProjectsResult) => ({
    status: "success" as const,
    data,
  });

  it("derives loading / unavailable / unauthenticated / empty / ready", () => {
    expect(deriveProjectsView({ status: "pending" })).toEqual({
      kind: "loading",
    });
    expect(deriveProjectsView({ status: "error" })).toEqual({
      kind: "unavailable",
    });
    expect(
      deriveProjectsView(state({ ok: false, reason: "unauthenticated" })),
    ).toEqual({ kind: "unauthenticated" });
    expect(
      deriveProjectsView(state({ ok: false, reason: "unavailable" })),
    ).toEqual({ kind: "unavailable" });
    expect(deriveProjectsView(state({ ok: true, projects: [] }))).toEqual({
      kind: "empty",
    });
    const ready = deriveProjectsView(
      state({
        ok: true,
        projects: [
          {
            id: INTENT_V1.projectId,
            name: "sv-playbook",
            createdAt: INTENT_V1.createdAt,
            activeIntentVersion: 1,
            activeIntentDigest: INTENT_V1.digest,
          },
        ],
      }),
    );
    expect(ready.kind).toBe("ready");
    if (ready.kind === "ready") {
      expect(ready.projects[0]?.activeIntentDigest).toBe(INTENT_V1.digest);
    }
  });
});

describe("draft <-> payload", () => {
  it("round-trips optional fields", () => {
    const draft = draftFromPayload({
      goal: "g",
      context: "c",
      constraints: ["a", "b"],
    });
    expect(draft).toEqual({ goal: "g", context: "c", constraints: "a\nb" });
    expect(payloadFromDraft(draft)).toEqual({
      goal: "g",
      context: "c",
      constraints: ["a", "b"],
    });
    expect(
      payloadFromDraft({ goal: "g", context: "", constraints: "" }),
    ).toEqual({ goal: "g" });
  });
});

describe("diffIntentPayloads", () => {
  it("reports only changed fields", () => {
    const diff = diffIntentPayloads(
      { goal: "old", context: "same", constraints: ["a"] },
      { goal: "new", context: "same", constraints: ["a", "b"] },
    );
    expect(diff).toEqual([
      { field: "goal", from: "old", to: "new" },
      { field: "constraints", from: "a", to: "a\nb" },
    ]);
    expect(diffIntentPayloads({ goal: "same" }, { goal: "same" })).toEqual([]);
  });
});

describe("intent editor state (AC5: conflict never loses the draft)", () => {
  it("expectedVersion comes from the active version, then from the conflict", () => {
    const state = createIntentEditorState(INTENT_V1);
    expect(expectedVersionFor(state)).toBe(1);
    const conflicted = applyAmendResult(state, {
      ok: false,
      reason: "conflict",
      conflict: CONFLICT,
    });
    expect(expectedVersionFor(conflicted)).toBe(2);
  });

  it("a conflict keeps the human draft and reason untouched", () => {
    const initial = createIntentEditorState(INTENT_V1);
    const editing = {
      ...initial,
      draft: {
        goal: "my careful draft",
        context: "do not lose",
        constraints: "x",
      },
      reason: "human reason",
    };
    const after = applyAmendResult(editing, {
      ok: false,
      reason: "conflict",
      conflict: CONFLICT,
    });
    expect(after.draft).toEqual(editing.draft);
    expect(after.reason).toBe("human reason");
    expect(after.conflict).toEqual(CONFLICT);
  });

  it("a successful amend adopts the new version and clears the conflict", () => {
    const conflicted = applyAmendResult(createIntentEditorState(INTENT_V1), {
      ok: false,
      reason: "conflict",
      conflict: CONFLICT,
    });
    const result: AmendIntentResult = {
      ok: true,
      previous: INTENT_V2,
      current: { ...INTENT_V2, version: 3, parentVersion: 2 },
    };
    const after = applyAmendResult(conflicted, result);
    expect(after.conflict).toBeNull();
    expect(after.base.version).toBe(3);
    expect(after.draft).toEqual(draftFromPayload(result.current.payload));
    expect(after.reason).toBe("");
  });

  it("rebase adopts the current payload as the new draft, explicitly", () => {
    const editing = {
      ...createIntentEditorState(INTENT_V1),
      draft: { goal: "my careful draft", context: "", constraints: "" },
    };
    const conflicted = applyAmendResult(editing, {
      ok: false,
      reason: "conflict",
      conflict: CONFLICT,
    });
    const rebased = rebaseIntentEditor(conflicted);
    expect(rebased.draft).toEqual(draftFromPayload(CONFLICT.currentPayload));
    expect(rebased.base.version).toBe(CONFLICT.currentVersion);
    expect(rebased.base.digest).toBe(CONFLICT.currentDigest);
    expect(rebased.conflict).toBeNull();
    // Without a conflict, rebase is a no-op.
    expect(rebaseIntentEditor(editing)).toEqual(editing);
  });
});
