import { randomUUID } from "node:crypto";

import {
  isUsableSession,
  toActiveSession,
  type ActiveSession,
  type HumanSessionRecord,
} from "../domain/session.js";
import {
  BOOTSTRAP_TOKEN_MIN_LENGTH,
  generateSessionToken,
  hashToken,
} from "../domain/tokens.js";

// Identity application service (PKG-020). Owns the use cases: provisioning
// the one-use bootstrap token, redeeming it into a durable session,
// authorizing a session token, and logout. Depends on the repository port
// only; Postgres and HTTP are adapters on either side.

export interface IdentityRepository {
  // Inserts the bootstrap row, or reports "unchanged" when a bootstrap row
  // with the same hash already exists — active or consumed. A one-use token
  // is never resurrected: re-provisioning the same configured token after a
  // restart must not make it redeemable again. Any other active bootstrap
  // is superseded (consumed) in the same transaction.
  ensureActiveBootstrap(
    record: HumanSessionRecord,
  ): Promise<"provisioned" | "unchanged">;

  // Atomically consumes the active bootstrap row with this hash and inserts
  // the session row. Returns false when no unconsumed bootstrap matches, so
  // concurrent redemptions produce exactly one session.
  redeemBootstrap(input: {
    tokenHash: string;
    consumedAt: Date;
    session: HumanSessionRecord;
  }): Promise<boolean>;

  findSessionByTokenHash(
    tokenHash: string,
  ): Promise<HumanSessionRecord | null>;

  revokeSession(id: string, revokedAt: Date): Promise<void>;
}

export type ProvisionResult =
  | { readonly ok: true; readonly status: "provisioned" | "unchanged" }
  | { readonly ok: false; readonly reason: "weak-token" };

export type RedeemResult =
  | {
      readonly ok: true;
      readonly sessionToken: string;
      readonly session: ActiveSession;
    }
  | { readonly ok: false };

export type SessionAuthFailure = "no-session" | "session-expired";

export type AuthorizeResult =
  | { readonly ok: true; readonly session: ActiveSession }
  | { readonly ok: false; readonly reason: SessionAuthFailure };

export type LogoutResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: SessionAuthFailure };

export interface IdentityService {
  provisionBootstrapToken(token: string): Promise<ProvisionResult>;
  redeemBootstrapToken(token: string): Promise<RedeemResult>;
  authorizeSessionToken(
    sessionToken: string | undefined,
  ): Promise<AuthorizeResult>;
  logoutSession(sessionToken: string | undefined): Promise<LogoutResult>;
}

// The surface the composition root hands to route authorization (PKG-029
// wires it): a real authorizer backed by durable human_sessions state.
export type HumanSessionAuthorizer = Pick<
  IdentityService,
  "authorizeSessionToken"
>;

export interface IdentityServiceDeps {
  readonly repository: IdentityRepository;
  readonly now: () => Date;
  readonly sessionTtlMs: number;
  // Defaults are the crypto-secure implementations; tests inject
  // deterministic versions.
  readonly generateToken?: () => string;
  readonly createId?: () => string;
}

export function createIdentityService(
  deps: IdentityServiceDeps,
): IdentityService {
  const generateToken = deps.generateToken ?? generateSessionToken;
  const createId = deps.createId ?? (() => randomUUID());

  async function authorize(
    sessionToken: string | undefined,
  ): Promise<AuthorizeResult> {
    if (sessionToken === undefined) {
      return { ok: false, reason: "no-session" };
    }
    const record = await deps.repository.findSessionByTokenHash(
      hashToken(sessionToken),
    );
    if (!record || !isUsableSession(record, deps.now())) {
      return { ok: false, reason: "session-expired" };
    }
    return { ok: true, session: toActiveSession(record) };
  }

  return {
    async provisionBootstrapToken(token) {
      if (token.length < BOOTSTRAP_TOKEN_MIN_LENGTH) {
        return { ok: false, reason: "weak-token" };
      }
      const status = await deps.repository.ensureActiveBootstrap({
        id: createId(),
        kind: "bootstrap",
        tokenHash: hashToken(token),
        createdAt: deps.now(),
        expiresAt: null,
        consumedAt: null,
        revokedAt: null,
      });
      return { ok: true, status };
    },

    async redeemBootstrapToken(token) {
      const now = deps.now();
      const sessionToken = generateToken();
      const session: HumanSessionRecord = {
        id: createId(),
        kind: "session",
        tokenHash: hashToken(sessionToken),
        createdAt: now,
        expiresAt: new Date(now.getTime() + deps.sessionTtlMs),
        consumedAt: null,
        revokedAt: null,
      };
      const redeemed = await deps.repository.redeemBootstrap({
        tokenHash: hashToken(token),
        consumedAt: now,
        session,
      });
      if (!redeemed) {
        return { ok: false };
      }
      return { ok: true, sessionToken, session: toActiveSession(session) };
    },

    async authorizeSessionToken(sessionToken) {
      return authorize(sessionToken);
    },

    async logoutSession(sessionToken) {
      const authorized = await authorize(sessionToken);
      if (!authorized.ok) {
        return authorized;
      }
      await deps.repository.revokeSession(authorized.session.id, deps.now());
      return { ok: true };
    },
  };
}
