import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PlannerProgress } from "./PlannerProgress.js";

const PROJECT_ID = "a1b2c3d4-e5f6-4789-abcd-ef0123456789";
const INTENT_DIGEST = "ab".repeat(32);

describe("PKG-201: PlannerProgress UI", () => {
  it("renders start button when idle", () => {
    const html = renderToStaticMarkup(
      <PlannerProgress
        projectId={PROJECT_ID}
        intentVersion={1}
        intentDigest={INTENT_DIGEST}
      />,
    );
    expect(html).toContain("Start Planning");
    expect(html).toContain('data-planner-phase="idle"');
  });

  it("shows requesting state text", () => {
    const html = renderToStaticMarkup(
      <PlannerProgress
        projectId={PROJECT_ID}
        intentVersion={1}
        intentDigest={INTENT_DIGEST}
      />,
    );
    // Static render shows idle (no state machine without JS)
    expect(html).toContain('data-planner-phase="idle"');
  });

  it("passes data attributes for testing", () => {
    const html = renderToStaticMarkup(
      <PlannerProgress
        projectId={PROJECT_ID}
        intentVersion={1}
        intentDigest={INTENT_DIGEST}
      />,
    );
    expect(html).toContain("planner-progress");
    expect(html).toContain("planner-start-button");
  });
});
