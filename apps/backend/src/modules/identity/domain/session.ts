// Identity domain (PKG-020): the human_sessions lifecycle as pure types and
// predicates. No Fastify, Kysely, pg, MCP, Git or OpenCode imports here
// (contract §3).

export type HumanSessionKind = "bootstrap" | "session";

// A stored credential row. Bootstrap rows carry the one-use bootstrap token
// (hashed) and are consumed on redemption; session rows carry the live
// session token (hashed) and expire or get revoked. Only hashes ever reach
// this record — raw tokens exist only at the interface boundary.
export interface HumanSessionRecord {
  readonly id: string;
  readonly kind: HumanSessionKind;
  readonly tokenHash: string;
  readonly createdAt: Date;
  readonly expiresAt: Date | null;
  readonly consumedAt: Date | null;
  readonly revokedAt: Date | null;
}

// The public, credential-free view of a live session.
export interface ActiveSession {
  readonly id: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export function isUsableSession(
  record: HumanSessionRecord,
  now: Date,
): boolean {
  return (
    record.kind === "session" &&
    record.revokedAt === null &&
    record.expiresAt !== null &&
    record.expiresAt.getTime() > now.getTime()
  );
}

export function toActiveSession(record: HumanSessionRecord): ActiveSession {
  if (record.expiresAt === null) {
    throw new Error("session rows always carry an expiry");
  }
  return {
    id: record.id,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
  };
}
