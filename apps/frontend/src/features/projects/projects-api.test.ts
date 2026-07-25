import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createProject,
  fetchIntent,
  fetchProjects,
  resumeProject,
  submitAmendment,
} from "./projects-api.js";

// API client tests for the projects feature (PKG-021): typed results for
// every expected failure (401/404/409/422/network), never thrown exceptions,
// never invented success.

const PROJECT = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "sv-playbook",
  createdAt: "2026-07-25T12:00:00.000Z",
  activeIntentVersion: 1,
};
const INTENT = {
  projectId: PROJECT.id,
  version: 1,
  parentVersion: null,
  authorSessionId: "22222222-2222-4222-8222-222222222222",
  digest: "a".repeat(64),
  reason: "Project created",
  payload: { goal: "Ship the S0 slice" },
  createdAt: "2026-07-25T12:00:00.000Z",
};
const CONFLICT_PROBLEM = {
  type: "urn:sv-playbook:problem:intent-version-conflict",
  title: "Intent version conflict",
  status: 409,
  currentVersion: 2,
  currentDigest: "b".repeat(64),
  currentPayload: { goal: "v2 goal" },
  recoveryHint:
    "Refetch the active intent, rebase your draft onto the current version, and retry with expectedVersion set to it.",
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type":
        status >= 400 ? "application/problem+json" : "application/json",
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchProjects", () => {
  it("parses the list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(200, {
          projects: [{ ...PROJECT, activeIntentDigest: INTENT.digest }],
        }),
      ),
    );
    const result = await fetchProjects();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.projects[0]?.activeIntentDigest).toBe(INTENT.digest);
    }
  });

  it("maps 401 to unauthenticated and network failure to unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(401, {
          type: "urn:sv-playbook:problem:unauthenticated",
          title: "Authentication required",
          status: 401,
          reason: "no-session",
        }),
      ),
    );
    expect(await fetchProjects()).toEqual({
      ok: false,
      reason: "unauthenticated",
    });

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect(await fetchProjects()).toEqual({
      ok: false,
      reason: "unavailable",
    });
  });
});

describe("createProject", () => {
  it("posts name + intent and parses the created pair", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(201, { project: PROJECT, intent: INTENT }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await createProject({
      name: "sv-playbook",
      intent: { goal: "Ship the S0 slice" },
    });
    expect(result.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/projects");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(JSON.parse(String(init.body))).toEqual({
      name: "sv-playbook",
      intent: { goal: "Ship the S0 slice" },
    });
  });
});

describe("resumeProject / fetchIntent", () => {
  it("maps 404 to not-found", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(404, {
          type: "urn:sv-playbook:problem:project-not-found",
          title: "Project not found",
          status: 404,
        }),
      ),
    );
    expect(await resumeProject(PROJECT.id)).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await fetchIntent(PROJECT.id)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});

describe("submitAmendment", () => {
  it("posts expectedVersion + payload + reason and parses previous/current", async () => {
    const current = { ...INTENT, version: 2, parentVersion: 1 };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(201, { previous: INTENT, current }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const result = await submitAmendment(PROJECT.id, {
      expectedVersion: 1,
      payload: { goal: "v2 goal" },
      reason: "tighten scope",
    });
    expect(result.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`/api/projects/${PROJECT.id}/intent/amendments`);
    expect(JSON.parse(String(init.body))).toEqual({
      expectedVersion: 1,
      payload: { goal: "v2 goal" },
      reason: "tighten scope",
    });
  });

  it("maps 409 to a typed conflict carrying current version, digest, payload and hint", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(409, CONFLICT_PROBLEM)),
    );
    const result = await submitAmendment(PROJECT.id, {
      expectedVersion: 1,
      payload: { goal: "draft" },
      reason: "r",
    });
    expect(result).toEqual({
      ok: false,
      reason: "conflict",
      conflict: CONFLICT_PROBLEM,
    });
  });
});
