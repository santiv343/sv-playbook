import {
  getJobResponseSchema,
  listJobEventsResponseSchema,
  listJobsResponseSchema,
  type JobDetail,
  type JobEventView,
  type JobSummary,
  JOBS_SIGNAL_SOURCE,
} from "@sv-playbook/contracts/jobs";

// Same-origin jobs API client (PKG-101). The session cookie is HttpOnly and
// handled entirely by the browser; this client never reads or stores it.
// Expected failures (401/404/network) come back as typed results, never
// thrown, and an unparseable success body is unavailable — never invented
// jobs (REQ-027).

export type JobsUnavailable = {
  readonly ok: false;
  readonly reason: "unauthenticated" | "unavailable";
};

export type ListJobsResult =
  | {
      readonly ok: true;
      readonly source: typeof JOBS_SIGNAL_SOURCE;
      readonly observedAt: string;
      readonly jobs: JobSummary[];
    }
  | JobsUnavailable;

export type GetJobResult =
  | {
      readonly ok: true;
      readonly source: typeof JOBS_SIGNAL_SOURCE;
      readonly observedAt: string;
      readonly job: JobDetail;
    }
  | {
      readonly ok: false;
      readonly reason: "unauthenticated" | "unavailable" | "not-found";
    };

export type ListJobEventsResult =
  | {
      readonly ok: true;
      readonly source: typeof JOBS_SIGNAL_SOURCE;
      readonly observedAt: string;
      readonly events: JobEventView[];
    }
  | {
      readonly ok: false;
      readonly reason: "unauthenticated" | "unavailable" | "not-found";
    };

async function get(path: string): Promise<Response | null> {
  try {
    return await fetch(path, { credentials: "same-origin" });
  } catch {
    return null;
  }
}

export async function fetchJobs(): Promise<ListJobsResult> {
  const response = await get("/api/jobs");
  if (!response) {
    return { ok: false, reason: "unavailable" };
  }
  if (response.status === 401) {
    return { ok: false, reason: "unauthenticated" };
  }
  if (!response.ok) {
    return { ok: false, reason: "unavailable" };
  }
  const parsed = listJobsResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    return { ok: false, reason: "unavailable" };
  }
  return { ok: true, ...parsed.data };
}

export async function fetchJob(jobId: string): Promise<GetJobResult> {
  const response = await get(`/api/jobs/${jobId}`);
  if (!response) {
    return { ok: false, reason: "unavailable" };
  }
  if (response.status === 401) {
    return { ok: false, reason: "unauthenticated" };
  }
  if (response.status === 404) {
    return { ok: false, reason: "not-found" };
  }
  if (!response.ok) {
    return { ok: false, reason: "unavailable" };
  }
  const parsed = getJobResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    return { ok: false, reason: "unavailable" };
  }
  return { ok: true, ...parsed.data };
}

export async function fetchJobEvents(
  jobId: string,
): Promise<ListJobEventsResult> {
  const response = await get(`/api/jobs/${jobId}/events`);
  if (!response) {
    return { ok: false, reason: "unavailable" };
  }
  if (response.status === 401) {
    return { ok: false, reason: "unauthenticated" };
  }
  if (response.status === 404) {
    return { ok: false, reason: "not-found" };
  }
  if (!response.ok) {
    return { ok: false, reason: "unavailable" };
  }
  const parsed = listJobEventsResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    return { ok: false, reason: "unavailable" };
  }
  return { ok: true, ...parsed.data };
}
