import { z } from "zod";

import { problemDetailsSchema } from "@sv-playbook/contracts/health";

// Projects/intent feature contracts (PKG-021). Single authored source for
// the canonical intent payload, the version metadata, the /api/projects/*
// request/response bodies, the safe event types, and the problem details the
// feature emits (REQ-005, contract §8/§11). Intent is the human's durable,
// append-only, CAS-activated direction for a project — plan/task schemas
// belong to their own packages and never appear here.

// The canonical payload is strict on purpose: unknown keys are rejected so
// the stored digest (sha256 over the RFC 8785 canonical form, computed in
// the backend domain) always covers exactly the declared intent.
export const intentPayloadSchema = z
  .object({
    goal: z.string().min(1),
    context: z.string().optional(),
    constraints: z.array(z.string().min(1)).optional(),
  })
  .strict();
export type IntentPayload = z.infer<typeof intentPayloadSchema>;

export const intentDigestSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const intentVersionSchema = z.object({
  projectId: z.uuid(),
  version: z.number().int().positive(),
  parentVersion: z.number().int().positive().nullable(),
  // The human session that authored the version (contract §8: author
  // principal). A reference by value, never a credential.
  authorSessionId: z.uuid(),
  digest: intentDigestSchema,
  reason: z.string().min(1),
  payload: intentPayloadSchema,
  createdAt: z.iso.datetime(),
});
export type IntentVersion = z.infer<typeof intentVersionSchema>;

export const projectSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  createdAt: z.iso.datetime(),
  activeIntentVersion: z.number().int().positive(),
});
export type Project = z.infer<typeof projectSchema>;

export const projectSummarySchema = projectSchema.extend({
  activeIntentDigest: intentDigestSchema,
});
export type ProjectSummary = z.infer<typeof projectSummarySchema>;

export const createProjectRequestSchema = z.object({
  name: z.string().min(1),
  intent: intentPayloadSchema,
  // Optional on create; the use case records "Project created" by default.
  reason: z.string().min(1).optional(),
});
export type CreateProjectRequest = z.infer<typeof createProjectRequestSchema>;

export const createProjectResponseSchema = z.object({
  project: projectSchema,
  intent: intentVersionSchema,
});
export type CreateProjectResponse = z.infer<typeof createProjectResponseSchema>;

export const listProjectsResponseSchema = z.object({
  projects: z.array(projectSummarySchema),
});
export type ListProjectsResponse = z.infer<typeof listProjectsResponseSchema>;

export const resumeProjectResponseSchema = createProjectResponseSchema;
export type ResumeProjectResponse = CreateProjectResponse;

export const getIntentResponseSchema = z.object({
  intent: intentVersionSchema,
});
export type GetIntentResponse = z.infer<typeof getIntentResponseSchema>;

// CAS activation: expectedVersion is obligatory (contract §8). A missing or
// stale value is a client error (422) or a conflict (409), never a silent
// overwrite.
export const amendIntentRequestSchema = z.object({
  expectedVersion: z.number().int().positive(),
  payload: intentPayloadSchema,
  reason: z.string().min(1),
});
export type AmendIntentRequest = z.infer<typeof amendIntentRequestSchema>;

export const amendIntentResponseSchema = z.object({
  previous: intentVersionSchema,
  current: intentVersionSchema,
});
export type AmendIntentResponse = z.infer<typeof amendIntentResponseSchema>;

// Safe application events (PKG-022 stream): references and digest only, no
// session material. Authored once here; the backend emits them inside the
// mutation transaction and consumers derive staleness from them.
export const PROJECT_EVENT_TYPES = {
  projectCreated: "ProjectCreated",
  intentAmended: "IntentAmended",
} as const;
export type ProjectEventType =
  (typeof PROJECT_EVENT_TYPES)[keyof typeof PROJECT_EVENT_TYPES];

export const projectCreatedEventPayloadSchema = z.object({
  projectId: z.uuid(),
  name: z.string().min(1),
  intentVersion: z.number().int().positive(),
  digest: intentDigestSchema,
});
export type ProjectCreatedEventPayload = z.infer<
  typeof projectCreatedEventPayloadSchema
>;

export const intentAmendedEventPayloadSchema = z.object({
  projectId: z.uuid(),
  version: z.number().int().positive(),
  parentVersion: z.number().int().positive(),
  digest: intentDigestSchema,
  reason: z.string().min(1),
});
export type IntentAmendedEventPayload = z.infer<
  typeof intentAmendedEventPayloadSchema
>;

// Problem type URNs emitted by the projects feature. Authored once here
// (the slice integration package may consolidate all catalogs into one
// registry; 401s reuse the auth catalog's unauthenticated URN).
export const PROJECTS_PROBLEM_TYPES = {
  projectNotFound: "urn:sv-playbook:problem:project-not-found",
  intentConflict: "urn:sv-playbook:problem:intent-version-conflict",
  invalidRequest: "urn:sv-playbook:problem:projects-invalid-request",
} as const;
export type ProjectsProblemType =
  (typeof PROJECTS_PROBLEM_TYPES)[keyof typeof PROJECTS_PROBLEM_TYPES];

// The typed, non-destructive exit for a CAS conflict (PRINCIPLE-010): the
// 409 body carries everything the human/frontend needs to recover — the
// winning version, its digest, its payload (for the diff) and the hint.
export const INTENT_CONFLICT_RECOVERY_HINT =
  "Refetch the active intent, rebase your draft onto the current version, and retry with expectedVersion set to it.";

export const intentConflictProblemSchema = problemDetailsSchema.extend({
  currentVersion: z.number().int().positive(),
  currentDigest: intentDigestSchema,
  currentPayload: intentPayloadSchema,
  recoveryHint: z.string().min(1),
});
export type IntentConflictProblem = z.infer<typeof intentConflictProblemSchema>;
