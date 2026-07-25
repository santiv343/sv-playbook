import { describe, expect, it } from "vitest";

import { createInMemoryProjectsRepository } from "../../projects/application/in-memory-projects-repository.js";
import { createProjectsService } from "../../projects/application/projects-service.js";
import type { MutationAndEvent } from "../application/authority-service.js";
import { createProjectOperationHandlers } from "../application/project-operation-handlers.js";

// Project operation handlers (PKG-100): the bridge from the authority
// registry to the projects use cases. The amend handler runs the SAME
// projects service with a runner bound to the authority transaction, so the
// operation mutation and its IntentAmended event commit with the proposal
// confirmation — no parallel path, no duplicated amend logic.

const HUMAN_SESSION_ID = "22222222-2222-4222-8222-222222222222";

function createFixture() {
  const repository = createInMemoryProjectsRepository();
  const projects = createProjectsService({
    repository,
    runner: {
      run: async (_event, mutate) => mutate(undefined),
    },
  });
  const handlers = createProjectOperationHandlers({ repository });
  const emitted: MutationAndEvent[] = [];
  const ctx = {
    exec: undefined as unknown,
    emit: async (event: MutationAndEvent) => {
      emitted.push(event);
    },
  };
  return { repository, projects, handlers, emitted, ctx };
}

async function seedProject(
  fixture: ReturnType<typeof createFixture>,
): Promise<string> {
  const created = await fixture.projects.createProject({
    name: "handler-it",
    intent: { goal: "v1 goal" },
    authorSessionId: HUMAN_SESSION_ID,
  });
  return created.project.id;
}

describe("projects.intent.amend handler", () => {
  it("executes the amend as the confirming human and emits IntentAmended", async () => {
    const fixture = createFixture();
    const projectId = await seedProject(fixture);
    const handler = fixture.handlers.get("projects.intent.amend")!;

    const outcome = await handler.execute({
      ...fixture.ctx,
      input: {
        projectId,
        expectedVersion: 1,
        payload: { goal: "v2 goal" },
        reason: "confirmed",
      },
      humanSessionId: HUMAN_SESSION_ID,
    });

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      const output = outcome.output as {
        current: { version: number; authorSessionId: string };
      };
      expect(output.current.version).toBe(2);
      // Authorship: the confirming human session, never the agent.
      expect(output.current.authorSessionId).toBe(HUMAN_SESSION_ID);
    }
    expect(fixture.emitted.map((e) => e.eventType)).toEqual(["IntentAmended"]);
    const intent = await fixture.projects.getIntent(projectId);
    expect(intent!.payload).toEqual({ goal: "v2 goal" });
  });

  it("a stale expected version maps to the typed stale outcome with the winner", async () => {
    const fixture = createFixture();
    const projectId = await seedProject(fixture);
    const handler = fixture.handlers.get("projects.intent.amend")!;
    const outcome = await handler.execute({
      ...fixture.ctx,
      input: {
        projectId,
        expectedVersion: 99,
        payload: { goal: "loser" },
        reason: "stale",
      },
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe("stale");
      if (outcome.reason === "stale") {
        expect(outcome.currentVersion).toBe(1);
      }
    }
    expect(fixture.emitted).toHaveLength(0);
  });

  it("a missing project maps to not-found", async () => {
    const fixture = createFixture();
    const handler = fixture.handlers.get("projects.intent.amend")!;
    const outcome = await handler.execute({
      ...fixture.ctx,
      input: {
        projectId: "99999999-9999-4999-8999-999999999999",
        expectedVersion: 1,
        payload: { goal: "x" },
        reason: "r",
      },
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(outcome).toEqual({ ok: false, reason: "not-found" });
  });

  it("readCurrentState returns the live version and document", async () => {
    const fixture = createFixture();
    const projectId = await seedProject(fixture);
    const handler = fixture.handlers.get("projects.intent.amend")!;
    const state = await handler.readCurrentState!({ projectId });
    expect(state).toEqual({ version: 1, document: { goal: "v1 goal" } });
    const missing = await handler.readCurrentState!({
      projectId: "99999999-9999-4999-8999-999999999999",
    });
    expect(missing).toBeNull();
  });
});

describe("read handlers", () => {
  it("projects.list returns the summaries", async () => {
    const fixture = createFixture();
    await seedProject(fixture);
    const handler = fixture.handlers.get("projects.list")!;
    const outcome = await handler.execute({
      ...fixture.ctx,
      input: {},
      humanSessionId: null,
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      const output = outcome.output as { projects: unknown[] };
      expect(output.projects).toHaveLength(1);
    }
  });

  it("projects.resume and projects.intent.get honor not-found", async () => {
    const fixture = createFixture();
    const projectId = await seedProject(fixture);
    const resume = fixture.handlers.get("projects.resume")!;
    const resumed = await resume.execute({
      ...fixture.ctx,
      input: { projectId },
      humanSessionId: null,
    });
    expect(resumed.ok).toBe(true);
    const missing = await resume.execute({
      ...fixture.ctx,
      input: { projectId: "99999999-9999-4999-8999-999999999999" },
      humanSessionId: null,
    });
    expect(missing).toEqual({ ok: false, reason: "not-found" });

    const getIntent = fixture.handlers.get("projects.intent.get")!;
    const intent = await getIntent.execute({
      ...fixture.ctx,
      input: { projectId },
      humanSessionId: null,
    });
    expect(intent.ok).toBe(true);
  });
});
