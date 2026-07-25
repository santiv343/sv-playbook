import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ArtifactView, ArtifactListItem } from "./ArtifactView.js";
import type { ArtifactDetail, ArtifactSummary } from "./artifacts-api.js";

describe("PKG-200-AC6: view shows provenance/digest/value with NO transcript", () => {
  const detail: ArtifactDetail = {
    id: "a1b2c3d4-e5f6-4789-abcd-ef0123456789",
    kind: "planning-cycle-v1",
    schemaVersion: "1",
    digest: "ab".repeat(32), // 64 hex chars
    producerPrincipal: "agent",
    producerAttemptId: "b2c3d4e5-f6a7-4890-bcde-f01234567890",
    parentArtifactIds: [],
    intentVersion: 1,
    intentDigest: "cd".repeat(32),
    createdAt: "2026-07-25T12:00:00Z",
    lineage: [],
    projectId: "a1b2c3d4-e5f6-4789-abcd-ef0123456789",
    value: {
      stage: "planned",
      plan: { milestones: [{ id: "m1", description: "Test milestone" }] },
    },
  };

  function render(jsx: React.ReactElement): string {
    return renderToStaticMarkup(jsx);
  }

  it("renders artifact kind", () => {
    const html = render(<ArtifactView artifact={detail} />);
    expect(html).toContain("planning-cycle-v1");
  });

  it("renders artifact digest", () => {
    const html = render(<ArtifactView artifact={detail} />);
    expect(html).toContain(detail.digest);
  });

  it("renders producer identity", () => {
    const html = render(<ArtifactView artifact={detail} />);
    expect(html).toContain("agent");
    expect(html).toContain(detail.producerAttemptId);
  });

  it("renders intent version and digest", () => {
    const html = render(<ArtifactView artifact={detail} />);
    expect(html).toContain("v1");
    expect(html).toContain(detail.intentDigest.slice(0, 16));
  });

  it("renders value payload with no transcript", () => {
    const html = render(<ArtifactView artifact={detail} />);
    expect(html).toContain("Test milestone");
    // NO transcript — no raw conversation or agent transcript content
    expect(html).not.toContain("transcript");
  });

  it("renders lineage", () => {
    const html = render(<ArtifactView artifact={detail} />);
    expect(html).toContain("Root artifact");
  });

  it("renders artifact list item", () => {
    const summary: ArtifactSummary = {
      id: detail.id,
      kind: detail.kind,
      digest: detail.digest,
      producerPrincipal: detail.producerPrincipal,
      producerAttemptId: detail.producerAttemptId,
      parentArtifactIds: detail.parentArtifactIds,
      intentVersion: detail.intentVersion,
      intentDigest: detail.intentDigest,
      createdAt: detail.createdAt,
      lineage: detail.lineage,
    };
    const html = render(<ArtifactListItem artifact={summary} />);
    expect(html).toContain("planning-cycle-v1");
  });

  it("shows provenance with parents when present", () => {
    const withParents: ArtifactDetail = {
      ...detail,
      parentArtifactIds: [
        "00000000-0000-0000-0000-000000000000",
      ],
      lineage: [
        "00000000-0000-0000-0000-000000000000",
      ],
    };
    const html = render(<ArtifactView artifact={withParents} />);
    expect(html).toContain("00000000-0000-0000-0000-000000000000");
  });
});
