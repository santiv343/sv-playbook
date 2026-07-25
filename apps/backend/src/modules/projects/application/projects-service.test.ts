import { PROJECT_EVENT_TYPES } from "@sv-playbook/contracts/projects";
import { describe, expect, it } from "vitest";

import { digestIntentPayload } from "../domain/intent.js";
import {
  createInMemoryProjectsRepository,
  createInMemoryMutationRunner,
} from "./in-memory-projects-repository.js";
import { createProjectsService } from "./projects-service.js";

// Unit tests for the projects application service (PKG-021), against
// in-memory adapters. The CAS race itself is proven against real Postgres in
// the repository integration test; here we prove the use-case semantics:
// versioning, digest, reasons, conflict results and safe events.

const SESSION_A = "22222222-2222-4222-8222-222222222222";
const SESSION_B = "33333333-3333-4333-8333-333333333333";

function setup() {
  const repository = createInMemoryProjectsRepository();
  const { runner, events } = createInMemoryMutationRunner();
  let tick = 0;
  const service = createProjectsService({
    repository,
    runner,
    now: () => new Date(Date.UTC(2026, 6, 25, 12, 0, tick++)),
    createId: () => "11111111-1111-4111-8111-111111111111",
  });
  return { service, repository, events };
}

const INTENT_V1 = { goal: "Ship the S0 slice", context: "local-first" };
const INTENT_V2 = { goal: "Ship the S0 slice", context: "local-first, docker" };

describe("createProject (AC1 semantics)", () => {
  it("creates project + intent v1 + ProjectCreated event, digest over canonical payload", async () => {
    const { service, events } = setup();
    const created = await service.createProject({
      name: "sv-playbook",
      intent: INTENT_V1,
      authorSessionId: SESSION_A,
    });

    expect(created.project.activeIntentVersion).toBe(1);
    expect(created.intent.version).toBe(1);
    expect(created.intent.parentVersion).toBeNull();
    expect(created.intent.authorSessionId).toBe(SESSION_A);
    expect(created.intent.reason).toBe("Project created");
    expect(created.intent.digest).toBe(digestIntentPayload(INTENT_V1));
    expect(created.intent.digest).toMatch(/^[0-9a-f]{64}$/);

    expect(events).toHaveLength(1);
    expect(events[0]!.eventType).toBe(PROJECT_EVENT_TYPES.projectCreated);
    expect(events[0]!.payload).toEqual({
      projectId: created.project.id,
      name: "sv-playbook",
      intentVersion: 1,
      digest: created.intent.digest,
    });
  });

  it("honors an explicit creation reason", async () => {
    const { service } = setup();
    const created = await service.createProject({
      name: "p",
      intent: INTENT_V1,
      reason: "Imported from notes",
      authorSessionId: SESSION_A,
    });
    expect(created.intent.reason).toBe("Imported from notes");
  });
});

describe("digest reproducibility (AC3)", () => {
  it("is stable across key ordering of the payload", () => {
    const a = digestIntentPayload({ goal: "g", context: "c" });
    const b = digestIntentPayload({ context: "c", goal: "g" });
    expect(a).toBe(b);
  });

  it("changes when the payload changes", () => {
    expect(digestIntentPayload({ goal: "g" })).not.toBe(
      digestIntentPayload({ goal: "h" }),
    );
  });
});

describe("resume/list (AC4 semantics)", () => {
  it("resumeProject returns the project with its active intent", async () => {
    const { service } = setup();
    const created = await service.createProject({
      name: "sv-playbook",
      intent: INTENT_V1,
      authorSessionId: SESSION_A,
    });
    const resumed = await service.resumeProject(created.project.id);
    expect(resumed?.project.id).toBe(created.project.id);
    expect(resumed?.intent.digest).toBe(created.intent.digest);
    expect(await service.resumeProject("missing")).toBeNull();
  });

  it("listProjects summarizes with the active version and digest", async () => {
    const { service } = setup();
    const created = await service.createProject({
      name: "sv-playbook",
      intent: INTENT_V1,
      authorSessionId: SESSION_A,
    });
    const list = await service.listProjects();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: created.project.id,
      name: "sv-playbook",
      activeIntentVersion: 1,
      activeIntentDigest: created.intent.digest,
    });
  });
});

describe("amendIntent (AC2/AC3 semantics)", () => {
  it("appends version 2 with parent 1 and emits IntentAmended", async () => {
    const { service, events } = setup();
    const created = await service.createProject({
      name: "sv-playbook",
      intent: INTENT_V1,
      authorSessionId: SESSION_A,
    });

    const amended = await service.amendIntent({
      projectId: created.project.id,
      expectedVersion: 1,
      payload: INTENT_V2,
      reason: "tighten scope",
      authorSessionId: SESSION_B,
    });

    expect(amended.ok).toBe(true);
    if (!amended.ok) return;
    expect(amended.previous.version).toBe(1);
    expect(amended.current.version).toBe(2);
    expect(amended.current.parentVersion).toBe(1);
    expect(amended.current.authorSessionId).toBe(SESSION_B);
    expect(amended.current.digest).toBe(digestIntentPayload(INTENT_V2));

    const intentEvents = events.filter(
      (e) => e.eventType === PROJECT_EVENT_TYPES.intentAmended,
    );
    expect(intentEvents).toHaveLength(1);
    expect(intentEvents[0]!.payload).toEqual({
      projectId: created.project.id,
      version: 2,
      parentVersion: 1,
      digest: amended.current.digest,
      reason: "tighten scope",
    });

    const active = await service.getIntent(created.project.id);
    expect(active?.version).toBe(2);
  });

  it("a stale expected version conflicts with the current version and emits nothing", async () => {
    const { service, repository, events } = setup();
    const created = await service.createProject({
      name: "sv-playbook",
      intent: INTENT_V1,
      authorSessionId: SESSION_A,
    });
    await service.amendIntent({
      projectId: created.project.id,
      expectedVersion: 1,
      payload: INTENT_V2,
      reason: "first amendment",
      authorSessionId: SESSION_A,
    });

    const conflicted = await service.amendIntent({
      projectId: created.project.id,
      expectedVersion: 1, // stale: active is now 2
      payload: { goal: "other" },
      reason: "second amendment",
      authorSessionId: SESSION_A,
    });

    expect(conflicted.ok).toBe(false);
    if (conflicted.ok || conflicted.reason !== "conflict") return;
    expect(conflicted.currentVersion).toBe(2);
    expect(conflicted.currentDigest).toBe(digestIntentPayload(INTENT_V2));
    expect(conflicted.currentPayload).toEqual(INTENT_V2);

    // No IntentAmended event and no third version appended on conflict.
    expect(
      events.filter((e) => e.eventType === PROJECT_EVENT_TYPES.intentAmended),
    ).toHaveLength(1);
    expect(
      await repository.listIntentVersions(created.project.id),
    ).toHaveLength(2);
  });

  it("returns not-found for an unknown project and emits nothing", async () => {
    const { service, events } = setup();
    const result = await service.amendIntent({
      projectId: "missing",
      expectedVersion: 1,
      payload: INTENT_V2,
      reason: "r",
      authorSessionId: SESSION_A,
    });
    expect(result).toEqual({ ok: false, reason: "not-found" });
    expect(events).toHaveLength(0);
  });

  it("keeps the full append-only history in order", async () => {
    const { service, repository } = setup();
    const created = await service.createProject({
      name: "sv-playbook",
      intent: INTENT_V1,
      authorSessionId: SESSION_A,
    });
    await service.amendIntent({
      projectId: created.project.id,
      expectedVersion: 1,
      payload: INTENT_V2,
      reason: "second",
      authorSessionId: SESSION_A,
    });
    await service.amendIntent({
      projectId: created.project.id,
      expectedVersion: 2,
      payload: { goal: "third" },
      reason: "third",
      authorSessionId: SESSION_A,
    });

    const history = await repository.listIntentVersions(created.project.id);
    expect(history.map((v) => v.version)).toEqual([1, 2, 3]);
    expect(history.map((v) => v.parentVersion)).toEqual([null, 1, 2]);
    expect(history.map((v) => v.reason)).toEqual([
      "Project created",
      "second",
      "third",
    ]);
  });
});
