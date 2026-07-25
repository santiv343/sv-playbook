import { describe, expect, it } from "vitest";

import {
  createInMemoryConversationsRepository,
  createInMemoryMutationRunner,
} from "./in-memory-conversations-repository.js";
import {
  createConversationsService,
  type AppendMessageResult,
  type ConversationsService,
} from "./conversations-service.js";

// Conversations application service unit tests (PKG-102): use-case semantics
// over in-memory adapters — scoping, idempotent append, exact order, closed
// provenance, and the safety guard. The real-Postgres AC evidence lives in
// the plugin/repository integration tests.

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_PROJECT_ID = "99999999-9999-4999-8999-999999999999";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  const hex = idCounter.toString(16).padStart(12, "0");
  return `55555555-5555-4555-8${hex.slice(0, 3)}-${hex}`;
}

function createHarness() {
  const repository = createInMemoryConversationsRepository([PROJECT_ID]);
  const { runner, events } = createInMemoryMutationRunner();
  const service = createConversationsService({
    repository,
    runner,
    now: () => new Date(Date.UTC(2026, 6, 25, 12)),
    createId: nextId,
  });
  return { repository, events, service };
}

async function createConversation(
  service: ConversationsService,
  title = "direction",
): Promise<string> {
  const created = await service.createConversation({
    projectId: PROJECT_ID,
    title,
    createdBySessionId: SESSION_ID,
  });
  if (!created.ok) throw new Error("setup: conversation not created");
  return created.conversation.id;
}

async function appendHuman(
  service: ConversationsService,
  conversationId: string,
  clientMessageId: string,
  content = `text ${clientMessageId}`,
): Promise<AppendMessageResult> {
  return service.appendHumanMessage({
    projectId: PROJECT_ID,
    conversationId,
    authorSessionId: SESSION_ID,
    clientMessageId,
    content,
  });
}

describe("create/list/get conversation", () => {
  it("creates a conversation inside its project and emits ConversationCreated", async () => {
    const { service, events } = createHarness();
    const created = await service.createConversation({
      projectId: PROJECT_ID,
      title: "sprint direction",
      createdBySessionId: SESSION_ID,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.conversation.projectId).toBe(PROJECT_ID);
    expect(created.conversation.createdBySessionId).toBe(SESSION_ID);
    expect(events).toHaveLength(1);
    expect(events[0]!.eventType).toBe("ConversationCreated");
    expect(events[0]!.payload).toEqual({
      conversationId: created.conversation.id,
      projectId: PROJECT_ID,
      title: "sprint direction",
    });
  });

  it("PKG-102-AC1: refuses to create a conversation in an unknown project", async () => {
    const { service, events } = createHarness();
    const created = await service.createConversation({
      projectId: OTHER_PROJECT_ID,
      title: "orphan",
      createdBySessionId: SESSION_ID,
    });
    expect(created).toEqual({ ok: false, reason: "project-not-found" });
    expect(events).toHaveLength(0);
  });

  it("PKG-102-AC1: get is scoped to the owning project", async () => {
    const { service } = createHarness();
    const conversationId = await createConversation(service);
    const found = await service.getConversation(PROJECT_ID, conversationId);
    expect(found?.id).toBe(conversationId);
    // The same id under another project does not exist (no existence leak).
    const foreign = await service.getConversation(
      OTHER_PROJECT_ID,
      conversationId,
    );
    expect(foreign).toBeNull();
  });

  it("lists conversations of the project with message counts", async () => {
    const { service } = createHarness();
    const first = await createConversation(service, "first");
    await createConversation(service, "second");
    await appendHuman(service, first, "c1");
    await appendHuman(service, first, "c2");
    const listed = await service.listConversations(PROJECT_ID);
    expect(listed.map((c) => c.title)).toEqual(["first", "second"]);
    expect(listed[0]!.messageCount).toBe(2);
    expect(listed[0]!.lastMessageAt).not.toBeNull();
    expect(listed[1]!.messageCount).toBe(0);
    expect(listed[1]!.lastMessageAt).toBeNull();
    expect(await service.listConversations(OTHER_PROJECT_ID)).toEqual([]);
  });
});

describe("append message", () => {
  it("appends a human message with session provenance and MessageAppended", async () => {
    const { service, events } = createHarness();
    const conversationId = await createConversation(service);
    const appended = await appendHuman(service, conversationId, "c1", "hola");
    expect(appended.ok).toBe(true);
    if (!appended.ok) return;
    expect(appended.deduplicated).toBe(false);
    expect(appended.message.kind).toBe("human");
    expect(appended.message.authorSessionId).toBe(SESSION_ID);
    expect(appended.message.position).toBe(1);
    const appendedEvents = events.filter(
      (event) => event.eventType === "MessageAppended",
    );
    expect(appendedEvents).toHaveLength(1);
    expect(appendedEvents[0]!.payload).toEqual({
      conversationId,
      projectId: PROJECT_ID,
      messageId: appended.message.id,
      kind: "human",
    });
  });

  it("PKG-102-AC2: append is idempotent by client message ID", async () => {
    const { service, events } = createHarness();
    const conversationId = await createConversation(service);
    const first = await appendHuman(
      service,
      conversationId,
      "retry-key",
      "text",
    );
    const replay = await appendHuman(
      service,
      conversationId,
      "retry-key",
      "text",
    );
    expect(first.ok && !first.deduplicated).toBe(true);
    expect(replay.ok && replay.deduplicated).toBe(true);
    if (first.ok && replay.ok) {
      expect(replay.message.id).toBe(first.message.id);
      expect(replay.message.position).toBe(1);
    }
    // One stored message, one event — the retry added nothing.
    const page = await service.listMessages(PROJECT_ID, conversationId, {});
    expect(page?.messages).toHaveLength(1);
    expect(
      events.filter((event) => event.eventType === "MessageAppended"),
    ).toHaveLength(1);
  });

  it("PKG-102-AC2: the same client ID with different content is a conflict", async () => {
    const { service } = createHarness();
    const conversationId = await createConversation(service);
    await appendHuman(service, conversationId, "retry-key", "original");
    const conflict = await appendHuman(
      service,
      conversationId,
      "retry-key",
      "changed",
    );
    expect(conflict).toEqual({ ok: false, reason: "client-id-conflict" });
    const page = await service.listMessages(PROJECT_ID, conversationId, {});
    expect(page?.messages.map((m) => m.content)).toEqual(["original"]);
  });

  it("PKG-102-AC3: positions are gapless and pagination rebuilds exact order", async () => {
    const { service } = createHarness();
    const conversationId = await createConversation(service);
    for (let index = 1; index <= 7; index += 1) {
      await appendHuman(service, conversationId, `c${index}`, `msg ${index}`);
    }
    const collected: number[] = [];
    let cursor: number | undefined;
    for (;;) {
      const page = await service.listMessages(PROJECT_ID, conversationId, {
        cursor,
        limit: 3,
      });
      expect(page).not.toBeNull();
      if (!page) return;
      collected.push(...page.messages.map((message) => message.position));
      if (!page.hasMore) break;
      expect(page.nextCursor).not.toBeNull();
      cursor = page.nextCursor!;
    }
    expect(collected).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("PKG-102-AC4: agent and tool provenance is recorded as itself, never human", async () => {
    const { service } = createHarness();
    const conversationId = await createConversation(service);
    const agent = await service.appendAgentMessage({
      projectId: PROJECT_ID,
      conversationId,
      agentRole: "human-interface",
      content: "propuesta",
      contextDigest: "a".repeat(64),
      contextSources: [{ kind: "project", ref: PROJECT_ID }],
    });
    expect(agent.ok).toBe(true);
    if (agent.ok) {
      expect(agent.message.kind).toBe("agent");
      expect(agent.message.agentRole).toBe("human-interface");
      expect(agent.message.authorSessionId).toBeNull();
      expect(agent.message.contextDigest).toBe("a".repeat(64));
      expect(agent.message.contextSources).toEqual([
        { kind: "project", ref: PROJECT_ID },
      ]);
    }
    const tool = await service.appendToolMessage({
      projectId: PROJECT_ID,
      conversationId,
      toolName: "bash",
      toolCallId: "call-9",
      content: "normalized result",
    });
    expect(tool.ok).toBe(true);
    if (tool.ok) {
      expect(tool.message.kind).toBe("tool");
      expect(tool.message.toolName).toBe("bash");
      expect(tool.message.authorSessionId).toBeNull();
    }
    const page = await service.listMessages(PROJECT_ID, conversationId, {});
    expect(page?.messages.map((m) => m.kind)).toEqual(["agent", "tool"]);
    expect(page?.messages.every((m) => m.authorSessionId === null)).toBe(true);
  });

  it("PKG-102-AC5: the safety guard rejects chain-of-thought/secret fields", async () => {
    const { service, events } = createHarness();
    const conversationId = await createConversation(service);
    const unsafe = await service.appendAgentMessage({
      projectId: PROJECT_ID,
      conversationId,
      agentRole: "planner",
      content: "visible",
      // A hostile caller bypassing the schema: the guard is the second rail.
      ...({ chainOfThought: "hidden" } as object),
    } as never);
    expect(unsafe).toEqual({ ok: false, reason: "unsafe-content" });
    expect(
      events.filter((e) => e.eventType === "MessageAppended"),
    ).toHaveLength(0);
  });

  it("append to a missing conversation is not-found, with no event", async () => {
    const { service, events } = createHarness();
    const missing = await service.appendHumanMessage({
      projectId: PROJECT_ID,
      conversationId: "88888888-8888-4888-8888-888888888888",
      authorSessionId: SESSION_ID,
      clientMessageId: "c1",
      content: "text",
    });
    expect(missing).toEqual({ ok: false, reason: "not-found" });
    expect(events).toHaveLength(0);
  });

  it("PKG-102-AC1: append through a foreign project path is not-found", async () => {
    const { service } = createHarness();
    const conversationId = await createConversation(service);
    const foreign = await service.appendHumanMessage({
      projectId: OTHER_PROJECT_ID,
      conversationId,
      authorSessionId: SESSION_ID,
      clientMessageId: "c1",
      content: "text",
    });
    expect(foreign).toEqual({ ok: false, reason: "not-found" });
    const page = await service.listMessages(
      OTHER_PROJECT_ID,
      conversationId,
      {},
    );
    expect(page).toBeNull();
  });

  it("rejects invalid input (empty content) without storing", async () => {
    const { service } = createHarness();
    const conversationId = await createConversation(service);
    const invalid = await service.appendHumanMessage({
      projectId: PROJECT_ID,
      conversationId,
      authorSessionId: SESSION_ID,
      clientMessageId: "c1",
      content: "",
    });
    expect(invalid).toEqual({ ok: false, reason: "invalid-input" });
  });
});
