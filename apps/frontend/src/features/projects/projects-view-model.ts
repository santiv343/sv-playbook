import type {
  IntentConflictProblem,
  IntentPayload,
  IntentVersion,
  ProjectSummary,
} from "@sv-playbook/contracts/projects";

import type { AmendIntentResult, ListProjectsResult } from "./projects-api.js";

// View-model derivation for the projects feature (PKG-021). Pure and
// testable without a QueryClient, mirroring the auth/health pattern.
// Invariants:
// - unavailable never renders as data; unauthenticated is its own state;
// - the intent editor holds the human draft in its own state, and a CAS
//   conflict NEVER drops it (AC5): the draft, the reason and the conflict
//   panel coexist until the human explicitly retries or rebases.

export interface ProjectsQueryState {
  status: "pending" | "error" | "success";
  data?: ListProjectsResult | undefined;
}

export type ProjectsViewModel =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "unauthenticated" }
  | { kind: "empty" }
  | { kind: "ready"; projects: ProjectSummary[] };

export function deriveProjectsView(
  state: ProjectsQueryState,
): ProjectsViewModel {
  if (state.status === "pending") {
    return { kind: "loading" };
  }
  if (state.status === "error" || !state.data) {
    return { kind: "unavailable" };
  }
  if (!state.data.ok) {
    return state.data.reason === "unauthenticated"
      ? { kind: "unauthenticated" }
      : { kind: "unavailable" };
  }
  return state.data.projects.length === 0
    ? { kind: "empty" }
    : { kind: "ready", projects: state.data.projects };
}

// The draft is the form-facing shape of the canonical payload: plain
// strings, constraints one per line. Conversion lives here, once.
export interface IntentDraft {
  readonly goal: string;
  readonly context: string;
  readonly constraints: string;
}

export function draftFromPayload(payload: IntentPayload): IntentDraft {
  return {
    goal: payload.goal,
    context: payload.context ?? "",
    constraints: (payload.constraints ?? []).join("\n"),
  };
}

export function payloadFromDraft(draft: IntentDraft): IntentPayload {
  const context = draft.context.trim();
  const constraints = draft.constraints
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return {
    goal: draft.goal.trim(),
    ...(context.length > 0 ? { context } : {}),
    ...(constraints.length > 0 ? { constraints } : {}),
  };
}

export interface IntentDiffEntry {
  readonly field: "goal" | "context" | "constraints";
  readonly from: string;
  readonly to: string;
}

// Field-level diff between two payloads (the conflict panel: human draft
// vs the winning version). Only changed fields appear.
export function diffIntentPayloads(
  from: IntentPayload,
  to: IntentPayload,
): IntentDiffEntry[] {
  const entries: IntentDiffEntry[] = [];
  const compare = (
    field: IntentDiffEntry["field"],
    a: string,
    b: string,
  ): void => {
    if (a !== b) {
      entries.push({ field, from: a, to: b });
    }
  };
  compare("goal", from.goal, to.goal);
  compare("context", from.context ?? "", to.context ?? "");
  compare(
    "constraints",
    (from.constraints ?? []).join("\n"),
    (to.constraints ?? []).join("\n"),
  );
  return entries;
}

// The version the draft edits against. Lightweight on purpose: the editor
// needs only version/digest/payload, and after a conflict these come from
// the 409 body — no fabricated full IntentVersion.
export interface IntentBase {
  readonly version: number;
  readonly digest: string;
  readonly payload: IntentPayload;
}

export interface IntentEditorState {
  readonly base: IntentBase;
  readonly draft: IntentDraft;
  readonly reason: string;
  readonly conflict: IntentConflictProblem | null;
}

export function createIntentEditorState(
  active: IntentVersion,
): IntentEditorState {
  return {
    base: {
      version: active.version,
      digest: active.digest,
      payload: active.payload,
    },
    draft: draftFromPayload(active.payload),
    reason: "",
    conflict: null,
  };
}

// The expected version for the next amendment: the winning version while a
// conflict is open, otherwise the version the draft is based on.
export function expectedVersionFor(state: IntentEditorState): number {
  return state.conflict ? state.conflict.currentVersion : state.base.version;
}

// Applies an amendment outcome. The AC5 rule: on conflict, draft and reason
// pass through untouched; only the conflict panel state changes.
export function applyAmendResult(
  state: IntentEditorState,
  result: AmendIntentResult,
): IntentEditorState {
  if (result.ok) {
    return {
      base: {
        version: result.current.version,
        digest: result.current.digest,
        payload: result.current.payload,
      },
      draft: draftFromPayload(result.current.payload),
      reason: "",
      conflict: null,
    };
  }
  if (result.reason === "conflict") {
    return { ...state, conflict: result.conflict };
  }
  return state;
}

// Explicit human choice: discard the draft and edit from the winning
// payload. Without an open conflict it is a no-op.
export function rebaseIntentEditor(
  state: IntentEditorState,
): IntentEditorState {
  if (!state.conflict) {
    return state;
  }
  return {
    base: {
      version: state.conflict.currentVersion,
      digest: state.conflict.currentDigest,
      payload: state.conflict.currentPayload,
    },
    draft: draftFromPayload(state.conflict.currentPayload),
    reason: state.reason,
    conflict: null,
  };
}
