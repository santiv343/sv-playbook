import type { IntentConflictProblem } from "@sv-playbook/contracts/projects";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ProjectIntentView } from "./ProjectIntentView.js";
import {
  createIntentEditorState,
  applyAmendResult,
} from "./projects-view-model.js";

// Component tests for the intent view (PKG-021), server-rendered like the
// auth/health features: the version and digest are always visible, and the
// conflict state shows the diff while the human draft stays in the form.

const noop = () => {};

const INTENT_V1 = {
  projectId: "11111111-1111-4111-8111-111111111111",
  version: 1,
  parentVersion: null,
  authorSessionId: "22222222-2222-4222-8222-222222222222",
  digest: "a".repeat(64),
  reason: "Project created",
  payload: { goal: "Ship the S0 slice", context: "local-first" },
  createdAt: "2026-07-25T12:00:00.000Z",
};

const CONFLICT: IntentConflictProblem = {
  type: "urn:sv-playbook:problem:intent-version-conflict",
  title: "Intent version conflict",
  status: 409,
  currentVersion: 2,
  currentDigest: "b".repeat(64),
  currentPayload: { goal: "someone else won", context: "local-first" },
  recoveryHint:
    "Refetch and retry with expectedVersion set to the current version.",
};

function render(state: Parameters<typeof ProjectIntentView>[0]["state"]) {
  return renderToStaticMarkup(
    <ProjectIntentView
      projectName="sv-playbook"
      state={state}
      pending={false}
      errorMessage={null}
      onDraftChange={noop}
      onReasonChange={noop}
      onAmend={noop}
      onRebase={noop}
    />,
  );
}

describe("ProjectIntentView", () => {
  it("renders the active version, digest and payload", () => {
    const html = render(createIntentEditorState(INTENT_V1));
    expect(html).toContain('data-intent-version="1"');
    expect(html).toContain("a".repeat(64));
    expect(html).toContain("Ship the S0 slice");
    expect(html).toContain('data-intent-amend="true"');
    expect(html).not.toContain("data-intent-conflict");
  });

  it("PKG-021-AC5: conflict shows version, digest, hint and diff — and keeps the human draft", () => {
    const editing = {
      ...createIntentEditorState(INTENT_V1),
      draft: {
        goal: "my careful human draft",
        context: "do not lose me",
        constraints: "",
      },
      reason: "human reason",
    };
    const conflicted = applyAmendResult(editing, {
      ok: false,
      reason: "conflict",
      conflict: CONFLICT,
    });
    const html = render(conflicted);

    // Conflict panel: current version, digest, recovery hint.
    expect(html).toContain('data-intent-conflict="true"');
    expect(html).toContain('data-conflict-version="2"');
    expect(html).toContain("b".repeat(64));
    expect(html).toContain("expectedVersion");

    // The diff of the human draft against the winning payload.
    expect(html).toContain("data-conflict-diff");
    expect(html).toContain("someone else won");

    // The human draft is still in the form, untouched.
    expect(html).toContain("my careful human draft");
    expect(html).toContain("do not lose me");
    expect(html).toContain('data-draft-preserved="true"');
  });

  it("offers retry (against the winning version) and rebase actions", () => {
    const conflicted = applyAmendResult(createIntentEditorState(INTENT_V1), {
      ok: false,
      reason: "conflict",
      conflict: CONFLICT,
    });
    const html = render(conflicted);
    expect(html).toContain('data-conflict-action="retry"');
    expect(html).toContain('data-conflict-action="rebase"');
  });
});
