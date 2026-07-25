import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchJob, fetchJobEvents, fetchJobs } from "./jobs-api.js";

// Jobs API client (PKG-101): same-origin, session cookie handled by the
// browser, typed results — a failure is never invented success.

const JOB_ID = "11111111-1111-4111-8111-111111111111";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type":
        status >= 400 ? "application/problem+json" : "application/json",
    },
  });
}

const SUMMARY = {
  id: JOB_ID,
  kind: "system.noop-v1",
  status: "succeeded",
  version: 3,
  detail: null,
  createdAt: "2026-07-25T00:00:00.000Z",
  updatedAt: "2026-07-25T00:00:01.000Z",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchJobs", () => {
  it("parses the list with its signal metadata", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(200, {
          source: "postgres:job-tables",
          observedAt: "2026-07-25T00:00:02.000Z",
          jobs: [SUMMARY],
        }),
      ),
    );
    const result = await fetchJobs();
    expect(result).toEqual({
      ok: true,
      source: "postgres:job-tables",
      observedAt: "2026-07-25T00:00:02.000Z",
      jobs: [SUMMARY],
    });
  });

  it("maps 401 to unauthenticated and network failure to unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(401, {})));
    expect(await fetchJobs()).toEqual({ ok: false, reason: "unauthenticated" });

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect(await fetchJobs()).toEqual({ ok: false, reason: "unavailable" });
  });

  it("an unparseable success body is unavailable, never fabricated jobs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(200, { jobs: "not-an-array" })),
    );
    expect(await fetchJobs()).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("fetchJob", () => {
  it("parses the detail with steps", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(200, {
          source: "postgres:job-tables",
          observedAt: "2026-07-25T00:00:02.000Z",
          job: { ...SUMMARY, input: { note: "api" }, result: null, steps: [] },
        }),
      ),
    );
    const result = await fetchJob(JOB_ID);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.job.id).toBe(JOB_ID);
      expect(fetch).toHaveBeenCalledWith(
        `/api/jobs/${JOB_ID}`,
        expect.objectContaining({ credentials: "same-origin" }),
      );
    }
  });

  it("maps 404 to not-found", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(404, {
          type: "urn:sv-playbook:problem:job-not-found",
          title: "Job not found",
          status: 404,
        }),
      ),
    );
    expect(await fetchJob(JOB_ID)).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("fetchJobEvents", () => {
  it("parses the audit events", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(200, {
          source: "postgres:job-tables",
          observedAt: "2026-07-25T00:00:02.000Z",
          events: [
            {
              sequence: 1,
              eventId: "33333333-3333-4333-8333-333333333333",
              jobId: JOB_ID,
              stepId: null,
              eventType: "JobCreated",
              occurredAt: "2026-07-25T00:00:00.000Z",
              payload: { jobId: JOB_ID },
            },
          ],
        }),
      ),
    );
    const result = await fetchJobEvents(JOB_ID);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.events).toHaveLength(1);
      expect(result.events[0]!.eventType).toBe("JobCreated");
    }
  });

  it("maps 404 to not-found and 401 to unauthenticated", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(404, {})));
    expect(await fetchJobEvents(JOB_ID)).toEqual({
      ok: false,
      reason: "not-found",
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(401, {})));
    expect(await fetchJobEvents(JOB_ID)).toEqual({
      ok: false,
      reason: "unauthenticated",
    });
  });
});
