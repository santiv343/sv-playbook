import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AuthStatusView } from "./AuthStatusView.js";
import type { AuthViewModel } from "./auth-view-model.js";
import { BootstrapForm } from "./BootstrapForm.js";

// Component tests for the auth feature (PKG-020), server-rendered like the
// health feature tests: states are visually distinct and no token or cookie
// value ever reaches the DOM.

const noop = () => {};

describe("BootstrapForm", () => {
  it("renders a single-use token form with no prefilled value", () => {
    const html = renderToStaticMarkup(
      <BootstrapForm
        pending={false}
        errorMessage={null}
        onSubmitToken={noop}
      />,
    );
    expect(html).toContain('data-auth-form="bootstrap"');
    expect(html).toContain('name="token"');
    expect(html).toContain('type="password"');
    expect(html).not.toContain("value=");
  });

  it("shows the bootstrap error without exposing the token", () => {
    const html = renderToStaticMarkup(
      <BootstrapForm
        pending={false}
        errorMessage="invalid-token"
        onSubmitToken={noop}
      />,
    );
    expect(html).toContain('data-auth-error="true"');
    expect(html).toContain("invalid-token");
  });

  it("disables submission while pending", () => {
    const html = renderToStaticMarkup(
      <BootstrapForm pending={true} errorMessage={null} onSubmitToken={noop} />,
    );
    expect(html).toContain("disabled");
  });
});

describe("AuthStatusView", () => {
  it("renders bootstrap-required with the form", () => {
    const view: AuthViewModel = { kind: "bootstrap-required" };
    const html = renderToStaticMarkup(
      <AuthStatusView
        view={view}
        pending={false}
        errorMessage={null}
        onSubmitToken={noop}
        onLogout={noop}
      />,
    );
    expect(html).toContain('data-auth-state="bootstrap-required"');
    expect(html).toContain('data-auth-form="bootstrap"');
  });

  it("renders session-expired distinctly, with the form to re-bootstrap", () => {
    const view: AuthViewModel = { kind: "session-expired" };
    const html = renderToStaticMarkup(
      <AuthStatusView
        view={view}
        pending={false}
        errorMessage={null}
        onSubmitToken={noop}
        onLogout={noop}
      />,
    );
    expect(html).toContain('data-auth-state="session-expired"');
    expect(html).toContain('data-auth-form="bootstrap"');
    expect(html).not.toContain('data-auth-state="active"');
  });

  it("renders the active state with expiry and a logout action", () => {
    const view: AuthViewModel = {
      kind: "active",
      expiresAt: "2026-07-25T12:00:00.000Z",
    };
    const html = renderToStaticMarkup(
      <AuthStatusView
        view={view}
        pending={false}
        errorMessage={null}
        onSubmitToken={noop}
        onLogout={noop}
      />,
    );
    expect(html).toContain('data-auth-state="active"');
    expect(html).toContain("2026-07-25T12:00:00.000Z");
    expect(html).toContain('data-auth-action="logout"');
    expect(html).not.toContain('data-auth-form="bootstrap"');
  });

  it("renders loading and unavailable distinctly", () => {
    const loading = renderToStaticMarkup(
      <AuthStatusView
        view={{ kind: "loading" }}
        pending={false}
        errorMessage={null}
        onSubmitToken={noop}
        onLogout={noop}
      />,
    );
    expect(loading).toContain('data-auth-state="loading"');

    const unavailable = renderToStaticMarkup(
      <AuthStatusView
        view={{ kind: "unavailable" }}
        pending={false}
        errorMessage={null}
        onSubmitToken={noop}
        onLogout={noop}
      />,
    );
    expect(unavailable).toContain('data-auth-state="unavailable"');
    expect(unavailable).not.toContain('data-auth-state="active"');
  });
});
