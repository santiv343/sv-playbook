import type { FastifyInstance, FastifyPluginAsync } from "fastify";

import type { ArtifactsService } from "../application/artifacts-service.js";

// Planning read API descriptor (PKG-200). Autocontained plugin — the slice
// integration package (PKG-209) registers it on the app. V1 exposes:
// - GET /api/plans/:projectId/artifacts — list artifacts for a project
// - GET /api/plans/:projectId/artifacts/:artifactId — get a single artifact
//
// These are READ-ONLY: artifact creation happens via the artifacts service
// called by planner/refuter roles. No transcript is returned (AC6).

export interface PlanningPluginDeps {
  artifactsService: ArtifactsService;
}

export const planningPlugin: FastifyPluginAsync<PlanningPluginDeps> = async (
  app: FastifyInstance,
  deps: PlanningPluginDeps,
) => {
  const { artifactsService } = deps;

  app.get<{
    Params: { projectId: string };
  }>("/api/plans/:projectId/artifacts", async (req, reply) => {
    const artifacts = await artifactsService.listByProject(
      req.params.projectId,
    );
    return reply.send({
      artifacts: artifacts.map((a) => ({
        id: a.id,
        kind: a.kind,
        digest: a.digest,
        producerPrincipal: a.producerPrincipal,
        producerAttemptId: a.producerAttemptId,
        parentArtifactIds: a.parentArtifactIds,
        intentVersion: a.intentVersion,
        intentDigest: a.intentDigest,
        createdAt: a.createdAt.toISOString(),
        lineage: a.parentArtifactIds,
      })),
    });
  });

  app.get<{
    Params: { projectId: string; artifactId: string };
  }>("/api/plans/:projectId/artifacts/:artifactId", async (req, reply) => {
    const artifact = await artifactsService.getArtifact(
      req.params.artifactId,
    );
    if (!artifact || artifact.projectId !== req.params.projectId) {
      return reply.status(404).send({
        type: "urn:sv-playbook:problem:artifact-not-found",
        title: "Artifact not found",
        status: 404,
      });
    }
    return reply.send({
      id: artifact.id,
      kind: artifact.kind,
      schemaVersion: artifact.schemaVersion,
      value: artifact.value,
      digest: artifact.digest,
      producerPrincipal: artifact.producerPrincipal,
      producerAttemptId: artifact.producerAttemptId,
      parentArtifactIds: artifact.parentArtifactIds,
      projectId: artifact.projectId,
      intentVersion: artifact.intentVersion,
      intentDigest: artifact.intentDigest,
      createdAt: artifact.createdAt.toISOString(),
    });
  });
};
