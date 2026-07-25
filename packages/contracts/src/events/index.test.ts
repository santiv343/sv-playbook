import { describe, expect, it } from "vitest";

import {
  appEventSchema,
  assertSafeEventPayload,
  assertSafeEventType,
  EVENTS_PROBLEM_TYPES,
  FORBIDDEN_EVENT_PAYLOAD_FIELDS,
  UnsafeEventPayloadError,
  UnsafeEventTypeError,
} from "./index.js";

function validEvent() {
  return {
    sequence: 7,
    eventId: crypto.randomUUID(),
    eventType: "task.status-changed",
    occurredAt: new Date().toISOString(),
    payload: { taskId: "task-1", status: "ready", position: 3 },
  };
}

describe("appEventSchema", () => {
  it("parses a valid application event", () => {
    const parsed = appEventSchema.parse(validEvent());
    expect(parsed.sequence).toBe(7);
    expect(parsed.payload).toEqual({
      taskId: "task-1",
      status: "ready",
      position: 3,
    });
  });

  it("rejects a non-positive sequence", () => {
    expect(() =>
      appEventSchema.parse({ ...validEvent(), sequence: 0 }),
    ).toThrow();
  });

  it("rejects an empty event type", () => {
    expect(() =>
      appEventSchema.parse({ ...validEvent(), eventType: "" }),
    ).toThrow();
  });

  it("rejects an event type with control characters (SSE injection)", () => {
    expect(() =>
      appEventSchema.parse({ ...validEvent(), eventType: "a\nid: 99" }),
    ).toThrow();
  });
});

describe("assertSafeEventType (PKG-022-D1)", () => {
  it("accepts ordinary event types", () => {
    expect(() => assertSafeEventType("task.status-changed")).not.toThrow();
    expect(() => assertSafeEventType("job.progress.v2")).not.toThrow();
  });

  it.each([
    ["task.status-changed\nid: 99999\nevent: forged\ndata: {}", "newline"],
    ["a\rb", "carriage return"],
    ["a\u0007b", "bell"],
    ["a\u007fb", "delete"],
    ["", "empty"],
  ])("rejects an event type containing %s", (eventType) => {
    expect(() => assertSafeEventType(eventType)).toThrow(UnsafeEventTypeError);
  });
});

describe("assertSafeEventPayload (PKG-022-AC5)", () => {
  it("documents a non-empty forbidden field list", () => {
    expect(FORBIDDEN_EVENT_PAYLOAD_FIELDS.length).toBeGreaterThan(0);
    expect(FORBIDDEN_EVENT_PAYLOAD_FIELDS).toEqual(
      expect.arrayContaining(["secret", "capability", "transcript"]),
    );
  });

  it("allows a safe nested payload", () => {
    expect(() =>
      assertSafeEventPayload({
        taskId: "task-1",
        status: "ready",
        position: 1,
        detail: { reason: null, attempts: 2, flags: [true, false] },
      }),
    ).not.toThrow();
  });

  it.each([
    [{ secret: "x" }, "secret"],
    [{ password: "x" }, "password"],
    [{ apiToken: "x" }, "token"],
    [{ capability: "signed-capability" }, "capability"],
    [{ cookie: "session=..." }, "cookie"],
    [{ authorization: "Bearer x" }, "authorization"],
    [{ credentials: { user: "u" } }, "credential"],
    [{ privateKey: "-----BEGIN" }, "private-key"],
    [{ connectionString: "postgres://u:p@h" }, "connection-string"],
    [{ nested: { rawTranscript: "full transcript" } }, "transcript"],
    [{ turns: [{ transcript: "..." }] }, "transcript"],
    [{ rawOutput: "provider raw output" }, "raw-output"],
  ])("rejects the forbidden field in %o", (payload, field) => {
    try {
      assertSafeEventPayload(payload);
      expect.unreachable(`expected ${field} to be rejected`);
    } catch (error) {
      expect(error).toBeInstanceOf(UnsafeEventPayloadError);
      expect((error as UnsafeEventPayloadError).field).toBe(field);
    }
  });

  it("rejects non-JSON values", () => {
    expect(() => assertSafeEventPayload({ when: new Date() })).toThrow(
      UnsafeEventPayloadError,
    );
    expect(() =>
      assertSafeEventPayload({ fn: () => 1 } as unknown as object),
    ).toThrow(UnsafeEventPayloadError);
    expect(() => assertSafeEventPayload({ missing: undefined })).toThrow(
      UnsafeEventPayloadError,
    );
  });
});

describe("EVENTS_PROBLEM_TYPES", () => {
  it("declares the unauthorized problem type", () => {
    expect(EVENTS_PROBLEM_TYPES.unauthorized).toMatch(
      /^urn:sv-playbook:problem:/,
    );
  });
});
