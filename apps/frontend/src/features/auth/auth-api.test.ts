import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchSession, submitBootstrap, submitLogout } from "./auth-api.js";

// API client for the auth feature (PKG-020): same-origin, cookies handled by
// the browser (HttpOnly), typed results — never thrown exceptions for
// expected auth failures, never the token in an outgoing body other than the
// bootstrap form submission itself.

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type":
        status >= 400 ? "application/problem+json" : "application/json",
    },
  });
}

const ACTIVE_SESSION = {
  status: "active",
  createdAt: "2026-07-25T00:00:00.000Z",
  expiresAt: "2026-07-25T12:00:00.000Z",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchSession", () => {
  it("parses an active session", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(200, ACTIVE_SESSION));
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchSession();
    expect(result).toEqual({ ok: true, session: ACTIVE_SESSION });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/session",
      expect.objectContaining({ credentials: "same-origin" }),
    );
  });

  it("maps a 401 typed problem to its reason", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(401, {
          type: "urn:sv-playbook:problem:unauthenticated",
          title: "Authentication required",
          status: 401,
          reason: "session-expired",
        }),
      ),
    );
    const result = await fetchSession();
    expect(result).toEqual({ ok: false, reason: "session-expired" });
  });

  it("maps network failures and untyped errors to unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect(await fetchSession()).toEqual({ ok: false, reason: "unavailable" });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("oops", { status: 500 })),
    );
    expect(await fetchSession()).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("submitBootstrap", () => {
  it("posts only the token and parses the session", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(201, { session: ACTIVE_SESSION }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await submitBootstrap("the-bootstrap-token");
    expect(result).toEqual({ ok: true, session: ACTIVE_SESSION });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/auth/bootstrap");
    expect(JSON.parse(String(init.body))).toEqual({
      token: "the-bootstrap-token",
    });
    expect(init.credentials).toBe("same-origin");
  });

  it("maps a 401 to invalid-bootstrap-token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(401, {
          type: "urn:sv-playbook:problem:unauthenticated",
          title: "Authentication required",
          status: 401,
          reason: "invalid-bootstrap-token",
        }),
      ),
    );
    expect(await submitBootstrap("wrong")).toEqual({
      ok: false,
      reason: "invalid-bootstrap-token",
    });
  });
});

describe("submitLogout", () => {
  it("posts and reports revoked", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(200, { status: "revoked" }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await submitLogout()).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/auth/logout");
    expect(init.method).toBe("POST");
    expect(init.body).toBeUndefined();
  });

  it("maps a 401 to its typed reason", async () => {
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
    expect(await submitLogout()).toEqual({ ok: false, reason: "no-session" });
  });
});
