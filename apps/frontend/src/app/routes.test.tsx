import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router";
import { describe, expect, it } from "vitest";

import { SESSION_QUERY_KEY } from "../features/auth/AuthPage.js";
import type { SessionResult } from "../features/auth/auth-api.js";
import { AppRoutes } from "./AppRoutes.js";

// Composition-root routing tests (PKG-029): the app composes the
// auth -> projects -> intent journey. Protected routes redirect to /auth
// without a live session; /auth redirects to /projects once the session is
// active; /health stays public. Rendered server-side with a seeded session
// query (no network, no effects).

const ACTIVE_SESSION: SessionResult = {
  ok: true,
  session: {
    status: "active",
    createdAt: "2026-07-25T00:00:00.000Z",
    expiresAt: "2026-07-26T00:00:00.000Z",
  },
};

const NO_SESSION: SessionResult = { ok: false, reason: "no-session" };

function renderAt(location: string, session: SessionResult): string {
  const queryClient = new QueryClient();
  queryClient.setQueryData(SESSION_QUERY_KEY, session);
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <StaticRouter location={location}>
        <AppRoutes />
      </StaticRouter>
    </QueryClientProvider>,
  );
}

describe("App routes (PKG-029)", () => {
  it("redirects /projects to auth when there is no session", () => {
    const html = renderAt("/projects", NO_SESSION);
    expect(html).not.toContain("data-projects-state");
    expect(html).not.toContain("data-project-create");
  });

  it("serves /projects to a live session", () => {
    const html = renderAt("/projects", ACTIVE_SESSION);
    expect(html).toContain("data-projects-state");
  });

  it("redirects the project detail route to auth without a session", () => {
    const html = renderAt("/projects/project-1", NO_SESSION);
    expect(html).not.toContain("data-project-detail-state");
    expect(html).not.toContain("data-intent-view");
  });

  it("redirects /proposals to auth without a session (PKG-100)", () => {
    const html = renderAt("/proposals", NO_SESSION);
    expect(html).not.toContain("data-proposals-state");
    const detail = renderAt("/proposals/proposal-1", NO_SESSION);
    expect(detail).not.toContain("data-proposal-detail-state");
    expect(detail).not.toContain("data-proposal-detail");
  });

  it("serves the proposals inbox to a live session (PKG-100)", () => {
    const html = renderAt("/proposals", ACTIVE_SESSION);
    expect(html).toContain("data-proposals-state");
  });

  it("serves the project detail route to a live session", () => {
    const html = renderAt("/projects/project-1", ACTIVE_SESSION);
    expect(html).toContain("data-project-detail-state");
  });

  it("shows the bootstrap form at /auth without a session", () => {
    const html = renderAt("/auth", NO_SESSION);
    expect(html).toContain('data-auth-form="bootstrap"');
  });

  it("never renders the bootstrap form at /auth for an active session", () => {
    // SSR note: <Navigate> is a no-op under StaticRouter, so a redirect
    // renders empty — the assertions are "the auth page is NOT here". The
    // real browser redirect is covered by the Playwright S0 flow.
    const html = renderAt("/auth", ACTIVE_SESSION);
    expect(html).not.toContain('data-auth-form="bootstrap"');
    expect(html).toBe("");
  });

  it("keeps /health public regardless of the session", () => {
    expect(renderAt("/health", NO_SESSION)).toContain("data-health-state");
    expect(renderAt("/health", ACTIVE_SESSION)).toContain("data-health-state");
  });

  it("delegates the root path to the session-gated projects route", () => {
    // Same SSR redirect semantics: "/" itself renders no product content.
    expect(renderAt("/", NO_SESSION)).toBe("");
    expect(renderAt("/", ACTIVE_SESSION)).toBe("");
  });
});
