import type {
  ArtifactRecord,
  ArtifactsRepository,
  CreateArtifactInput,
} from "./artifacts-service.js";

export class InMemoryArtifactsRepository implements ArtifactsRepository {
  private readonly store = new Map<string, ArtifactRecord>();

  async insert(
    input: CreateArtifactInput & {
      id: string;
      digest: string;
      createdAt: Date;
    },
  ): Promise<ArtifactRecord> {
    const record: ArtifactRecord = {
      id: input.id,
      kind: input.kind,
      schemaVersion: input.schemaVersion,
      value: input.value,
      digest: input.digest,
      producerPrincipal: input.producerPrincipal,
      producerAttemptId: input.producerAttemptId,
      parentArtifactIds: [...input.parentArtifactIds],
      projectId: input.projectId,
      intentVersion: input.intentVersion,
      intentDigest: input.intentDigest,
      createdAt: input.createdAt,
    };
    this.store.set(record.id, record);
    return record;
  }

  async findById(id: string): Promise<ArtifactRecord | undefined> {
    return this.store.get(id);
  }

  async findByIds(ids: readonly string[]): Promise<ArtifactRecord[]> {
    return ids
      .map((id) => this.store.get(id))
      .filter((r): r is ArtifactRecord => r !== undefined);
  }

  async listByProject(projectId: string): Promise<ArtifactRecord[]> {
    return [...this.store.values()].filter(
      (r) => r.projectId === projectId,
    );
  }
}
