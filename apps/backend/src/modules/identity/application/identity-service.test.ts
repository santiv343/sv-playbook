import { describe, expect, it } from "vitest";

import { hashToken } from "../domain/tokens.js";
import { createIdentityService } from "./identity-service.js";
import { createInMemoryIdentityRepository } from "./in-memory-identity-repository.js";

// Unit tests for the identity application service (PKG-020). The repository
// port is exercised through the in-memory adapter; HTTP and Postgres live in
// their own test files.

const BOOTSTRAP_TOKEN = "bootstrap-token-with-enough-entropy-0123456789";

function fixedClock(startIso: string) {
  let current = new Date(startIso);
  return {
    now: () => current,
    advance(ms: number) {
      current = new Date(current.getTime() + ms);
    },
  };
}

function createHarness(startIso = "2026-07-25T00:00:00.000Z") {
  const clock = fixedClock(startIso);
  const repository = createInMemoryIdentityRepository();
  let tokenCounter = 0;
  let idCounter = 0;
  const service = createIdentityService({
    repository,
    now: clock.now,
    sessionTtlMs: 60_000,
    generateToken: () => `session-token-${++tokenCounter}`,
    createId: () => `id-${++idCounter}`,
  });
  return { service, repository, clock };
}

describe("bootstrap token provisioning", () => {
  it("provisions a token hashed and idempotently (restart-safe)", async () => {
    const { service, repository } = createHarness();
    const first = await service.provisionBootstrapToken(BOOTSTRAP_TOKEN);
    expect(first).toEqual({ ok: true, status: "provisioned" });

    // Re-provisioning the same token (e.g. backend restart) changes nothing.
    const again = await service.provisionBootstrapToken(BOOTSTRAP_TOKEN);
    expect(again).toEqual({ ok: true, status: "unchanged" });

    // Only the hash is ever persisted, never the raw token.
    const rows = repository.dumpRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(hashToken(BOOTSTRAP_TOKEN));
    expect(JSON.stringify(rows)).not.toContain(BOOTSTRAP_TOKEN);
  });

  it("rejects a weak bootstrap token", async () => {
    const { service } = createHarness();
    const result = await service.provisionBootstrapToken("short");
    expect(result).toEqual({ ok: false, reason: "weak-token" });
  });

  it("a newly provisioned token supersedes the previous one", async () => {
    const { service } = createHarness();
    await service.provisionBootstrapToken(BOOTSTRAP_TOKEN);
    await service.provisionBootstrapToken(
      "replacement-token-with-enough-entropy-9876543210",
    );
    const old = await service.redeemBootstrapToken(BOOTSTRAP_TOKEN);
    expect(old.ok).toBe(false);
  });
});

describe("redeemBootstrapToken", () => {
  it("creates exactly one session and invalidates the token (AC1)", async () => {
    const { service, repository } = createHarness();
    await service.provisionBootstrapToken(BOOTSTRAP_TOKEN);

    const result = await service.redeemBootstrapToken(BOOTSTRAP_TOKEN);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sessionToken).toBe("session-token-1");
    expect(result.session.id).toBe("id-2");
    expect(result.session.expiresAt.getTime()).toBe(
      new Date("2026-07-25T00:00:00.000Z").getTime() + 60_000,
    );

    // Exactly one session row exists and the raw token is nowhere.
    const sessions = repository
      .dumpRows()
      .filter((row) => row.kind === "session");
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.tokenHash).toBe(hashToken("session-token-1"));

    // Replay of the same bootstrap token fails (one-use).
    const replay = await service.redeemBootstrapToken(BOOTSTRAP_TOKEN);
    expect(replay.ok).toBe(false);
    expect(
      repository.dumpRows().filter((row) => row.kind === "session"),
    ).toHaveLength(1);
  });

  it("fails for an unknown token without creating a session (AC2)", async () => {
    const { service, repository } = createHarness();
    await service.provisionBootstrapToken(BOOTSTRAP_TOKEN);
    const wrong = await service.redeemBootstrapToken(
      "wrong-token-with-enough-entropy-000000000000",
    );
    expect(wrong.ok).toBe(false);
    expect(
      repository.dumpRows().filter((row) => row.kind === "session"),
    ).toHaveLength(0);
  });
});

describe("authorizeSessionToken", () => {
  it("accepts a live session", async () => {
    const { service } = createHarness();
    await service.provisionBootstrapToken(BOOTSTRAP_TOKEN);
    const redeemed = await service.redeemBootstrapToken(BOOTSTRAP_TOKEN);
    if (!redeemed.ok) throw new Error("redeem failed");
    const auth = await service.authorizeSessionToken(redeemed.sessionToken);
    expect(auth.ok).toBe(true);
  });

  it("reports no-session when the token is absent", async () => {
    const { service } = createHarness();
    expect(await service.authorizeSessionToken(undefined)).toEqual({
      ok: false,
      reason: "no-session",
    });
  });

  it("reports session-expired for an unknown token", async () => {
    const { service } = createHarness();
    expect(await service.authorizeSessionToken("never-issued")).toEqual({
      ok: false,
      reason: "session-expired",
    });
  });

  it("reports session-expired once the session passes its expiry (AC3)", async () => {
    const { service, clock } = createHarness();
    await service.provisionBootstrapToken(BOOTSTRAP_TOKEN);
    const redeemed = await service.redeemBootstrapToken(BOOTSTRAP_TOKEN);
    if (!redeemed.ok) throw new Error("redeem failed");

    clock.advance(60_001);
    expect(await service.authorizeSessionToken(redeemed.sessionToken)).toEqual(
      { ok: false, reason: "session-expired" },
    );
  });

  it("reports session-expired after revocation (AC3)", async () => {
    const { service } = createHarness();
    await service.provisionBootstrapToken(BOOTSTRAP_TOKEN);
    const redeemed = await service.redeemBootstrapToken(BOOTSTRAP_TOKEN);
    if (!redeemed.ok) throw new Error("redeem failed");

    await service.logoutSession(redeemed.sessionToken);
    expect(await service.authorizeSessionToken(redeemed.sessionToken)).toEqual(
      { ok: false, reason: "session-expired" },
    );
  });
});

describe("logoutSession", () => {
  it("revokes the session durably (AC5)", async () => {
    const { service, repository } = createHarness();
    await service.provisionBootstrapToken(BOOTSTRAP_TOKEN);
    const redeemed = await service.redeemBootstrapToken(BOOTSTRAP_TOKEN);
    if (!redeemed.ok) throw new Error("redeem failed");

    expect(await service.logoutSession(redeemed.sessionToken)).toEqual({
      ok: true,
    });
    const session = repository
      .dumpRows()
      .find((row) => row.kind === "session");
    expect(session?.revokedAt).not.toBeNull();

    // A second logout on the same token is not a success.
    expect(await service.logoutSession(redeemed.sessionToken)).toEqual({
      ok: false,
      reason: "session-expired",
    });
  });

  it("fails without a session", async () => {
    const { service } = createHarness();
    expect(await service.logoutSession(undefined)).toEqual({
      ok: false,
      reason: "no-session",
    });
  });
});
