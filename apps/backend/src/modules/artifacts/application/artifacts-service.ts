import { randomUUID } from "node:crypto";

import { digestArtifactPayload } from "../domain/artifact.js";

// Artifacts application service (PKG-200). Owns artifact lifecycle:
// create (immutable, append-only), get, verify-lineage, stale check.
// No generic mutation (AC2). Intent digest mismatch marks stale (AC5).

export interface ArtifactRecord {
  readonly id: string;
  readonly kind: string;
  readonly schemaVersion: string;
  readonly value: unknown;
  readonly digest: string;
  readonly producerPrincipal: string;
  readonly producerAttemptId: string;
  readonly parentArtifactIds: readonly string[];
  readonly projectId: string;
  readonly intentVersion: number;
  readonly intentDigest: string;
  readonly createdAt: Date;
}

export type CreateArtifactInput = {
  kind: string;
  schemaVersion: string;
  value: unknown;
  producerPrincipal: string;
  producerAttemptId: string;
  parentArtifactIds: readonly string[];
  projectId: string;
  intentVersion: number;
  intentDigest: string;
  // Optional: if provided, validates against this as the active digest (AC5).
  projectActiveIntentDigest?: string;
};

export interface ArtifactsRepository {
  insert(
    input: CreateArtifactInput & {
      id: string;
      digest: string;
      createdAt: Date;
    },
  ): Promise<ArtifactRecord>;
  findById(id: string): Promise<ArtifactRecord | undefined>;
  findByIds(ids: readonly string[]): Promise<ArtifactRecord[]>;
  listByProject(projectId: string): Promise<ArtifactRecord[]>;
}

export interface ArtifactsServiceDeps {
  repository: ArtifactsRepository;
}

export interface ArtifactsService {
  createArtifact(input: CreateArtifactInput): Promise<ArtifactRecord>;
  getArtifact(id: string): Promise<ArtifactRecord | undefined>;
  listByProject(projectId: string): Promise<ArtifactRecord[]>;
  verifyLineage(
    artifactId: string,
    expectedAncestors: readonly string[],
  ): Promise<boolean>;
  isStale(artifactId: string, activeIntentDigest: string): Promise<boolean>;
}

export function createArtifactsService(
  deps: ArtifactsServiceDeps,
): ArtifactsService {
  const { repository } = deps;

  async function createArtifact(
    input: CreateArtifactInput,
  ): Promise<ArtifactRecord> {
    // Stale check (AC5): if active digest provided, validate match
    if (
      input.projectActiveIntentDigest !== undefined &&
      input.intentDigest !== input.projectActiveIntentDigest
    ) {
      throw new Error(
        `stale: intent digest ${input.intentDigest} does not match active ${input.projectActiveIntentDigest}`,
      );
    }

    // Parent lineage check (AC4): all parents must exist
    if (input.parentArtifactIds.length > 0) {
      const parents = await repository.findByIds(input.parentArtifactIds);
      const found = new Set(parents.map((p) => p.id));
      for (const pid of input.parentArtifactIds) {
        if (!found.has(pid)) {
          throw new Error(`parent not found: artifact ${pid} does not exist`);
        }
      }
    }

    const id = randomUUID();
    const digest = digestArtifactPayload(input.value);
    const createdAt = new Date();

    return repository.insert({
      ...input,
      id,
      digest,
      createdAt,
    });
  }

  async function getArtifact(id: string): Promise<ArtifactRecord | undefined> {
    return repository.findById(id);
  }

  async function verifyLineage(
    artifactId: string,
    expectedAncestors: readonly string[],
  ): Promise<boolean> {
    const artifact = await repository.findById(artifactId);
    if (!artifact) return false;

    const actualAncestors = artifact.parentArtifactIds;
    if (actualAncestors.length !== expectedAncestors.length) return false;

    // Order matters in lineage
    for (let i = 0; i < actualAncestors.length; i++) {
      if (actualAncestors[i] !== expectedAncestors[i]) return false;
    }

    // All ancestors must exist in the store
    if (actualAncestors.length > 0) {
      const parents = await repository.findByIds(actualAncestors);
      if (parents.length !== actualAncestors.length) return false;
    }

    return true;
  }

  async function isStale(
    artifactId: string,
    activeIntentDigest: string,
  ): Promise<boolean> {
    const artifact = await repository.findById(artifactId);
    if (!artifact) return true;
    return artifact.intentDigest !== activeIntentDigest;
  }

  async function listByProject(projectId: string): Promise<ArtifactRecord[]> {
    return repository.listByProject(projectId);
  }

  return {
    createArtifact,
    getArtifact,
    listByProject,
    verifyLineage,
    isStale,
  };
}
