import { z } from "zod";

import { problemDetailsSchema } from "@sv-playbook/contracts/health";

// Auth feature contracts (PKG-020). Single authored source for the shape of
// /api/auth/* request/response bodies and typed auth problem details.
// No contract here ever carries a session token or cookie value: the session
// credential travels exclusively in the HttpOnly Set-Cookie/Cookie headers.

export const bootstrapRequestSchema = z.object({
  token: z.string().min(1),
});
export type BootstrapRequest = z.infer<typeof bootstrapRequestSchema>;

export const sessionInfoSchema = z.object({
  status: z.literal("active"),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export type SessionInfo = z.infer<typeof sessionInfoSchema>;

export const bootstrapResponseSchema = z.object({
  session: sessionInfoSchema,
});
export type BootstrapResponse = z.infer<typeof bootstrapResponseSchema>;

export const logoutResponseSchema = z.object({
  status: z.literal("revoked"),
});
export type LogoutResponse = z.infer<typeof logoutResponseSchema>;

// Typed reason extension on problem details for auth endpoints. It lets the
// frontend distinguish "never authenticated" from "session expired/revoked"
// without matching on prose, while the HTTP status stays the authority
// (401 auth, 403 authority — contract §11).
export const authProblemReasonSchema = z.enum([
  "no-session",
  "session-expired",
  "invalid-bootstrap-token",
  "invalid-origin",
  "invalid-request",
]);
export type AuthProblemReason = z.infer<typeof authProblemReasonSchema>;

export const authProblemSchema = problemDetailsSchema.extend({
  reason: authProblemReasonSchema,
});
export type AuthProblem = z.infer<typeof authProblemSchema>;

// Problem type URNs emitted by the auth feature. Authored once here.
export const AUTH_PROBLEM_TYPES = {
  unauthenticated: "urn:sv-playbook:problem:unauthenticated",
  invalidOrigin: "urn:sv-playbook:problem:invalid-origin",
  invalidRequest: "urn:sv-playbook:problem:invalid-request",
} as const;
export type AuthProblemType =
  (typeof AUTH_PROBLEM_TYPES)[keyof typeof AUTH_PROBLEM_TYPES];
