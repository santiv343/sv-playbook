import type { FindingItem } from "./refuter-api.js";

export interface FindingsViewProps {
  readonly findings: readonly FindingItem[];
}

export function FindingsView({ findings }: FindingsViewProps) {
  if (findings.length === 0) return null;

  return (
    <div className="findings-view" data-findings-count={findings.length}>
      <h4>Refutation Findings</h4>
      {findings.map((f) => (
        <div
          key={f.findingId}
          className="finding"
          data-finding-id={f.findingId}
          data-finding-severity={f.severity}
        >
          <div className="finding-header">
            <span className="finding-severity" data-finding-severity-badge>
              {f.severity.toUpperCase()}
            </span>
            <span className="finding-claim" data-finding-claim>
              {f.claim}
            </span>
          </div>

          <div className="finding-detail">
            <div className="finding-evidence" data-finding-evidence>
              <strong>Evidence:</strong> {f.evidence}
            </div>
            <div className="finding-consequence" data-finding-consequence>
              <strong>Consequence:</strong> {f.consequence}
            </div>
            <div className="finding-resolution" data-finding-resolution>
              <strong>Resolution:</strong> {f.suggestedResolution}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function NoMaterialFindingsView({
  justification,
}: {
  readonly justification: string;
}) {
  return (
    <div
      className="findings-view no-material-findings"
      data-no-material-findings
    >
      <h4>Refutation Complete — No Material Findings</h4>
      <p data-no-material-justification>{justification}</p>
    </div>
  );
}
