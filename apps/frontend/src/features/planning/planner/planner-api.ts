// Planner API client (PKG-201). Read-only: fetches planning job status and
// triggers planning requests via the backend.

export interface RequestPlanningInput {
  readonly projectId: string;
  readonly intentVersion: number;
  readonly intentDigest: string;
}

export interface RequestPlanningResponse {
  readonly jobId: string;
  readonly statusUrl: string;
}

export interface PlannerJobStatus {
  readonly jobId: string;
  readonly status: string;
  readonly detail: string | null;
}

export async function requestPlanning(
  input: RequestPlanningInput,
): Promise<RequestPlanningResponse> {
  const res = await fetch("/api/operations/planning.request-planning", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`requestPlanning failed (${res.status}): ${body}`);
  }
  return res.json() as Promise<RequestPlanningResponse>;
}

export async function fetchPlannerJobStatus(
  jobId: string,
): Promise<PlannerJobStatus> {
  const res = await fetch(`/api/jobs/${jobId}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch job status: ${res.status}`);
  }
  const data = await res.json();
  return {
    jobId: data.job?.id ?? jobId,
    status: data.job?.status ?? "unknown",
    detail: data.job?.detail ?? null,
  };
}
