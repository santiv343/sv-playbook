import {
  amendIntentRequestSchema,
  amendIntentResponseSchema,
  createProjectRequestSchema,
  createProjectResponseSchema,
  getIntentResponseSchema,
  intentConflictProblemSchema,
  listProjectsResponseSchema,
  type AmendIntentRequest,
  type CreateProjectRequest,
  type IntentConflictProblem,
  type IntentVersion,
  type Project,
  type ProjectSummary,
} from "@sv-playbook/contracts/projects";

// Same-origin projects API client (PKG-021). The session cookie is HttpOnly
// and handled entirely by the browser; this client never reads or stores it.
// Expected failures (401/404/409/422/network) come back as typed results,
// never thrown, and never as invented success.

export type ProjectsFailureReason =
  "unauthenticated" | "unavailable" | "not-found" | "invalid-request";

export type ProjectsFailure = {
  readonly ok: false;
  readonly reason: ProjectsFailureReason;
};

export type ListProjectsResult =
  { readonly ok: true; readonly projects: ProjectSummary[] } | ProjectsFailure;

export type CreateProjectResult =
  | {
      readonly ok: true;
      readonly project: Project;
      readonly intent: IntentVersion;
    }
  | ProjectsFailure;

export type ResumeProjectResult = CreateProjectResult;

export type GetIntentResult =
  { readonly ok: true; readonly intent: IntentVersion } | ProjectsFailure;

export type AmendIntentResult =
  | {
      readonly ok: true;
      readonly previous: IntentVersion;
      readonly current: IntentVersion;
    }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly conflict: IntentConflictProblem;
    }
  | ProjectsFailure;

const JSON_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, application/problem+json",
} as const;

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, {
    ...init,
    headers: { ...JSON_HEADERS, ...init?.headers },
    credentials: "same-origin",
  });
}

function mapFailureStatus(status: number): ProjectsFailureReason {
  if (status === 401 || status === 403) {
    return "unauthenticated";
  }
  if (status === 404) {
    return "not-found";
  }
  if (status === 422) {
    return "invalid-request";
  }
  return "unavailable";
}

export async function fetchProjects(): Promise<ListProjectsResult> {
  let response: Response;
  try {
    response = await request("/api/projects");
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = listProjectsResponseSchema.parse(await response.json());
    return { ok: true, projects: body.projects };
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}

export async function createProject(
  input: CreateProjectRequest,
): Promise<CreateProjectResult> {
  let response: Response;
  try {
    response = await request("/api/projects", {
      method: "POST",
      body: JSON.stringify(createProjectRequestSchema.parse(input)),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = createProjectResponseSchema.parse(await response.json());
    return { ok: true, project: body.project, intent: body.intent };
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}

export async function resumeProject(
  projectId: string,
): Promise<ResumeProjectResult> {
  let response: Response;
  try {
    response = await request(`/api/projects/${projectId}`);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = createProjectResponseSchema.parse(await response.json());
    return { ok: true, project: body.project, intent: body.intent };
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}

export async function fetchIntent(projectId: string): Promise<GetIntentResult> {
  let response: Response;
  try {
    response = await request(`/api/projects/${projectId}/intent`);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = getIntentResponseSchema.parse(await response.json());
    return { ok: true, intent: body.intent };
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}

export async function submitAmendment(
  projectId: string,
  input: AmendIntentRequest,
): Promise<AmendIntentResult> {
  let response: Response;
  try {
    response = await request(`/api/projects/${projectId}/intent/amendments`, {
      method: "POST",
      body: JSON.stringify(amendIntentRequestSchema.parse(input)),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = amendIntentResponseSchema.parse(await response.json());
    return { ok: true, previous: body.previous, current: body.current };
  }
  if (response.status === 409) {
    try {
      const conflict = intentConflictProblemSchema.parse(await response.json());
      return { ok: false, reason: "conflict", conflict };
    } catch {
      return { ok: false, reason: "unavailable" };
    }
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}
