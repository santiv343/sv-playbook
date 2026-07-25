import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HealthStatusView } from "./HealthStatusView.js";
import type { HealthViewModel } from "./health-view-model.js";

const CHECKS_FAILED = {
  config: "ok" as const,
  database: "failed" as const,
  migrations: "failed" as const,
};

describe("HealthStatusView", () => {
  it("renders the ready state", () => {
    const view: HealthViewModel = {
      kind: "ready",
      observedAt: "2026-07-25T00:00:00.000Z",
    };
    const html = renderToStaticMarkup(<HealthStatusView view={view} />);
    expect(html).toContain("ready");
    expect(html).toContain('data-health-state="ready"');
  });

  it("renders the degraded state as live but not ready", () => {
    const view: HealthViewModel = {
      kind: "degraded",
      checks: CHECKS_FAILED,
      observedAt: "2026-07-25T00:00:00.000Z",
    };
    const html = renderToStaticMarkup(<HealthStatusView view={view} />);
    expect(html).toContain('data-health-state="degraded"');
    expect(html).toContain("database");
  });

  it("renders unavailable distinctly and never as healthy", () => {
    const view: HealthViewModel = { kind: "unavailable" };
    const html = renderToStaticMarkup(<HealthStatusView view={view} />);
    expect(html).toContain('data-health-state="unavailable"');
    expect(html).toContain("unavailable");
    expect(html).not.toContain('data-health-state="ready"');
    expect(html).not.toContain("healthy");
  });

  it("renders loading distinctly", () => {
    const html = renderToStaticMarkup(
      <HealthStatusView view={{ kind: "loading" }} />,
    );
    expect(html).toContain('data-health-state="loading"');
  });
});
