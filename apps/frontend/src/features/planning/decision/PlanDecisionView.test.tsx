import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PlanDecisionView } from "./PlanDecisionView.js";
import type { PlanBundle } from "./decision-api.js";

const BUNDLE: PlanBundle = {
  refutedArtifactId: "r1",
  projectId: "p1",
  intentVersion: 1,
  intentDigest: "a".repeat(64),
  milestones: [{ id: "m1", description: "Ship S1" }],
  findings: [{ findingId: "f1", description: "No material findings" }],
  taskProposals: [
    { taskId: "t1", description: "First task", dependsOn: [] },
    { taskId: "t2", description: "Second task", dependsOn: ["t1"] },
  ],
};

describe("PKG-203-AC7: UI shows the exact bundle, no copy/paste/transcript needed", () => {
  it("renders milestones, findings, and task proposals with their dependencies", () => {
    const html = renderToStaticMarkup(
      <PlanDecisionView bundle={BUNDLE} onDecide={() => {}} />,
    );
    expect(html).toContain("Ship S1");
    expect(html).toContain("No material findings");
    expect(html).toContain('data-task-proposal-id="t1"');
    expect(html).toContain('data-task-proposal-id="t2"');
    expect(html).toContain('data-task-proposal-depends-on="t1"');
  });

  it("renders accept/reject/amend as distinct typed actions, not a free-text box", () => {
    const html = renderToStaticMarkup(
      <PlanDecisionView bundle={BUNDLE} onDecide={() => {}} />,
    );
    expect(html).toContain('data-action="accept-plan"');
    expect(html).toContain('data-action="reject-plan"');
    expect(html).toContain('data-action="amend-plan"');
  });

  it("has no textarea/input for pasting a transcript", () => {
    const html = renderToStaticMarkup(
      <PlanDecisionView bundle={BUNDLE} onDecide={() => {}} />,
    );
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("<input");
  });
});
