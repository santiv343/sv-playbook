import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FindingsView, NoMaterialFindingsView } from "./FindingsView.js";
import type { FindingItem } from "./refuter-api.js";

describe("PKG-202-AC6: UI distinguishes a finding from evidence mechanically", () => {
  const findings: readonly FindingItem[] = [
    {
      findingId: "f1",
      severity: "high",
      claim: "Milestone ordering violates dependency constraints",
      evidence: "M2 depends on M1 but M2 is scheduled before M1",
      consequence: "Implementers start M2 before M1 is ready",
      suggestedResolution: "Reorder milestones",
    },
    {
      findingId: "f2",
      severity: "critical",
      claim: "Missing security review milestone",
      evidence: "No milestone covers security review",
      consequence: "Security issues discovered late",
      suggestedResolution: "Add security review milestone",
    },
  ];

  it("renders findings with data-finding-severity and data-finding-id", () => {
    const html = renderToStaticMarkup(<FindingsView findings={findings} />);
    expect(html).toContain('data-finding-severity="high"');
    expect(html).toContain('data-finding-severity="critical"');
    expect(html).toContain('data-finding-id="f1"');
    expect(html).toContain('data-finding-id="f2"');
  });

  it("renders evidence with data-finding-evidence — mechanically distinct from the finding", () => {
    const html = renderToStaticMarkup(<FindingsView findings={findings} />);

    // AC6: evidence is inside data-finding-evidence, while the
    // finding itself is identified by data-finding-severity.
    // These are different data attributes — a test or selector
    // can query findings and evidence independently.
    expect(html).toContain('data-finding-severity="high"');
    expect(html).toContain("data-finding-evidence");
    expect(html).toContain("M2 depends on M1 but M2 is scheduled before M1");

    // The evidence text is NOT in a data-finding-severity element
    // (it has a different data attribute) — mechanical distinction.
    const severityPos = html.indexOf('data-finding-severity="high"');
    const evidencePos = html.indexOf("data-finding-evidence");
    expect(severityPos).not.toBe(-1);
    expect(evidencePos).not.toBe(-1);
    expect(severityPos).toBeLessThan(evidencePos);
  });

  it("renders claim, consequence, and resolution separate from evidence", () => {
    const html = renderToStaticMarkup(<FindingsView findings={findings} />);
    expect(html).toContain("data-finding-claim");
    expect(html).toContain("data-finding-consequence");
    expect(html).toContain("data-finding-resolution");
    expect(html).toContain("data-finding-evidence");

    // Each piece has its own data attribute — mechanical selectability
    expect(html).toContain(
      "Milestone ordering violates dependency constraints",
    );
    expect(html).toContain("Reorder milestones");
  });

  it("renders no-material-findings with a separate view", () => {
    const html = renderToStaticMarkup(
      <NoMaterialFindingsView justification="All dependencies correctly ordered after thorough review" />,
    );
    expect(html).toContain("data-no-material-findings");
    expect(html).toContain("data-no-material-justification");
    expect(html).toContain(
      "All dependencies correctly ordered after thorough review",
    );
  });

  it("returns null for empty findings array", () => {
    const html = renderToStaticMarkup(<FindingsView findings={[]} />);
    expect(html).toBe("");
  });

  it("shows finding count as data attribute", () => {
    const html = renderToStaticMarkup(<FindingsView findings={findings} />);
    expect(html).toContain('data-findings-count="2"');
  });
});
