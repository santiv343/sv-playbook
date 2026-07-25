import {
  authProblemSchema,
  bootstrapRequestSchema,
  bootstrapResponseSchema,
  logoutResponseSchema,
  sessionInfoSchema,
  type AuthProblemReason,
  type SessionInfo,
} from "@sv-playbook/contracts/auth";

// Same-origin auth API client (PKG-020). The session cookie is HttpOnly and
// handled entirely by the browser; this client never reads or stores it.
// Expected auth failures (401/403) come back as typed reasons, never thrown.

export type SessionResult =
  | { readonly ok: true; readonly session: SessionInfo }
  | { readonly ok: false; readonly reason: AuthProblemReason | "unavailable" };

export type BootstrapResult = SessionResult;

export type LogoutResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: AuthProblemReason | "unavailable" };

async function parseProblemReason(
  response: Response,
): Promise<AuthProblemReason | "unavailable"> {
  try {
    const problem = authProblemSchema.parse(await response.json());
    return problem.reason;
  } catch {
    return "unavailable";
  }
}

export async function fetchSession(): Promise<SessionResult> {
  let response: Response;
  try {
    response = await fetch("/api/auth/session", {
      headers: { accept: "application/json, application/problem+json" },
      credentials: "same-origin",
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    return {
      ok: true,
      session: sessionInfoSchema.parse(await response.json()),
    };
  }
  return { ok: false, reason: await parseProblemReason(response) };
}

export async function submitBootstrap(
  token: string,
): Promise<BootstrapResult> {
  let response: Response;
  try {
    response = await fetch("/api/auth/bootstrap", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, application/problem+json",
      },
      credentials: "same-origin",
      body: JSON.stringify(bootstrapRequestSchema.parse({ token })),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = bootstrapResponseSchema.parse(await response.json());
    return { ok: true, session: body.session };
  }
  return { ok: false, reason: await parseProblemReason(response) };
}

export async function submitLogout(): Promise<LogoutResult> {
  let response: Response;
  try {
    response = await fetch("/api/auth/logout", {
      method: "POST",
      headers: { accept: "application/json, application/problem+json" },
      credentials: "same-origin",
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    logoutResponseSchema.parse(await response.json());
    return { ok: true };
  }
  return { ok: false, reason: await parseProblemReason(response) };
}
