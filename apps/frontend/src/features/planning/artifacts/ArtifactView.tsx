import type { ArtifactDetail, ArtifactSummary } from "./artifacts-api.js";

// Artifact view (PKG-200, AC6): shows provenance, digest, and value with
// NO transcript. Each artifact displays its kind, schema version, digest,
// producer identity, lineage (parent artifacts), and the value payload.
// Used as a fixture by the planning page — rendering is declarative,
// data-driven, and testable via SSR assertions.

export interface ArtifactViewProps {
  readonly artifact: ArtifactDetail;
}

export function ArtifactView({ artifact }: ArtifactViewProps) {
  return (
    <div className="artifact-view" data-artifact-id={artifact.id}>
      <dl>
        <dt>Kind</dt>
        <dd data-artifact-kind>{artifact.kind}</dd>

        <dt>Schema Version</dt>
        <dd data-artifact-schema-version>{artifact.schemaVersion}</dd>

        <dt>Digest</dt>
        <dd data-artifact-digest>{artifact.digest}</dd>

        <dt>Producer</dt>
        <dd data-artifact-producer>
          {artifact.producerPrincipal} ({artifact.producerAttemptId})
        </dd>

        <dt>Intent</dt>
        <dd data-artifact-intent>
          v{artifact.intentVersion} — {artifact.intentDigest.slice(0, 16)}...
        </dd>

        <dt>Created</dt>
        <dd data-artifact-created>{artifact.createdAt}</dd>

        {artifact.parentArtifactIds.length > 0 && (
          <>
            <dt>Parents</dt>
            <dd data-artifact-parents>
              {artifact.parentArtifactIds.join(", ")}
            </dd>
          </>
        )}

        <dt>Lineage</dt>
        <dd data-artifact-lineage>
          {artifact.lineage.length > 0
            ? artifact.lineage.join(" → ")
            : "Root artifact"}
        </dd>
      </dl>

      <section className="artifact-value">
        <h4>Value</h4>
        <pre data-artifact-value>
          {JSON.stringify(artifact.value, null, 2)}
        </pre>
      </section>
    </div>
  );
}

export function ArtifactListItem({ artifact }: { artifact: ArtifactSummary }) {
  return (
    <div
      className="artifact-list-item"
      data-artifact-id={artifact.id}
      data-artifact-kind={artifact.kind}
    >
      <span data-artifact-digest-short>{artifact.digest.slice(0, 12)}...</span>
      <span data-artifact-kind-label>{artifact.kind}</span>
      <span data-artifact-producer-label>
        by {artifact.producerPrincipal}
      </span>
      <span data-artifact-created-label>{artifact.createdAt}</span>
    </div>
  );
}
