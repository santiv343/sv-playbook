// Artifacts API client (PKG-200). Read-only: fetches artifact lists and
// details from the planning plugin's read endpoints.

export interface ArtifactSummary {
  readonly id: string;
  readonly kind: string;
  readonly digest: string;
  readonly producerPrincipal: string;
  readonly producerAttemptId: string;
  readonly parentArtifactIds: readonly string[];
  readonly intentVersion: number;
  readonly intentDigest: string;
  readonly createdAt: string;
  readonly lineage: readonly string[];
}

export interface ArtifactDetail extends ArtifactSummary {
  readonly schemaVersion: string;
  readonly value: unknown;
  readonly projectId: string;
}

export interface ArtifactListResponse {
  readonly artifacts: readonly ArtifactSummary[];
}

export interface ArtifactDetailResponse extends ArtifactDetail {}

export async function fetchArtifacts(
  projectId: string,
): Promise<ArtifactListResponse> {
  const res = await fetch(`/api/plans/${projectId}/artifacts`);
  if (!res.ok) {
    throw new Error(`Failed to fetch artifacts: ${res.status}`);
  }
  return res.json() as Promise<ArtifactListResponse>;
}

export async function fetchArtifact(
  projectId: string,
  artifactId: string,
): Promise<ArtifactDetailResponse> {
  const res = await fetch(
    `/api/plans/${projectId}/artifacts/${artifactId}`,
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch artifact: ${res.status}`);
  }
  return res.json() as Promise<ArtifactDetailResponse>;
}
