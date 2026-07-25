import type { AppEvent } from "@sv-playbook/contracts/events";
import { describe, expect, it, vi } from "vitest";

import {
  createEventStreamClient,
  type EventConnectionStatus,
} from "./event-client.js";

const encoder = new TextEncoder();

function eventChunk(sequence: number, eventType = "test.event"): string {
  const event = {
    sequence,
    eventId: crypto.randomUUID(),
    eventType,
    occurredAt: new Date().toISOString(),
    payload: { n: sequence },
  };
  return `id: ${sequence}\nevent: ${eventType}\ndata: ${JSON.stringify(event)}\n\n`;
}

type Producer = (
  controller: ReadableStreamDefaultController<Uint8Array>,
) => void;

function sseResponse(produce: Producer): Promise<Response> {
  const stream = new ReadableStream<Uint8Array>({ start: produce });
  return Promise.resolve(
    new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    }),
  );
}

function emitAndStayOpen(...chunks: string[]): Producer {
  return (controller) => {
    for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
  };
}

function emitThenError(error: Error, ...chunks: string[]): Producer {
  return (controller) => {
    for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
    // Error on a later macrotask: erroring synchronously inside start()
    // discards the queued chunks before the reader can consume them.
    setTimeout(() => controller.error(error), 0);
  };
}

interface Harness {
  calls: AppEvent[];
  statuses: EventConnectionStatus[];
  sleeps: number[];
}

function harness() {
  const state: Harness = { calls: [], statuses: [], sleeps: [] };
  return {
    state,
    options: {
      url: "http://backend.test/api/events",
      backoff: { initialMs: 100, maxMs: 400, maxAttempts: 3 },
      sleep: (ms: number) => {
        state.sleeps.push(ms);
        return Promise.resolve();
      },
      onEvent: (event: AppEvent) => state.calls.push(event),
      onStatusChange: (status: EventConnectionStatus) =>
        state.statuses.push(status),
    },
  };
}

describe("event stream client", () => {
  it("delivers events in order and dedups by sequence", async () => {
    const { state, options } = harness();
    const client = createEventStreamClient({
      ...options,
      fetchFn: () =>
        sseResponse(
          emitAndStayOpen(
            eventChunk(1),
            eventChunk(2),
            eventChunk(2),
            eventChunk(3),
          ),
        ),
    });
    client.start();
    await vi.waitFor(() =>
      expect(state.calls.map((e) => e.sequence)).toEqual([1, 2, 3]),
    );
    expect(client.duplicateCount).toBe(1);
    expect(client.status).toBe("connected");
    expect(client.lastEventSequence).toBe(3);
    await client.stop();
    expect(client.status).toBe("closed");
  });

  it("keepalive comments are not product progress", async () => {
    const { state, options } = harness();
    const client = createEventStreamClient({
      ...options,
      fetchFn: () =>
        sseResponse(emitAndStayOpen(": keepalive\n\n", ": keepalive\n\n")),
    });
    client.start();
    await vi.waitFor(() => expect(client.status).toBe("connected"));
    // Give the parser a chance to (wrongly) treat comments as events.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(state.calls).toEqual([]);
    expect(client.lastEventSequence).toBe(0);
    expect(client.lastEventAt).toBeNull();
    await client.stop();
  });

  it("PKG-022-AC4: survives a disconnect, reports degraded and resumes from the last sequence", async () => {
    const { state, options } = harness();
    const seenCursors: Array<string | null> = [];
    let call = 0;
    const client = createEventStreamClient({
      ...options,
      fetchFn: (_url, init) => {
        call += 1;
        seenCursors.push(new Headers(init?.headers).get("Last-Event-ID"));
        if (call === 1) {
          return sseResponse(
            emitThenError(new Error("network drop"), eventChunk(1)),
          );
        }
        // The server replays from the cursor; the duplicate of sequence 1
        // must be filtered client-side.
        return sseResponse(emitAndStayOpen(eventChunk(1), eventChunk(2)));
      },
    });
    client.start();
    await vi.waitFor(() =>
      expect(state.calls.map((e) => e.sequence)).toEqual([1, 2]),
    );
    expect(state.statuses).toContain("degraded");
    expect(client.status).toBe("connected");
    expect(seenCursors[0]).toBeNull();
    expect(seenCursors[1]).toBe("1");
    expect(client.duplicateCount).toBe(1);
    await client.stop();
  });

  it("a 401 response is terminal: unavailable, no retry", async () => {
    const { state, options } = harness();
    let fetches = 0;
    const client = createEventStreamClient({
      ...options,
      fetchFn: () => {
        fetches += 1;
        return Promise.resolve(new Response("unauthorized", { status: 401 }));
      },
    });
    client.start();
    await vi.waitFor(() => expect(client.status).toBe("unavailable"));
    expect(fetches).toBe(1);
    expect(state.calls).toEqual([]);
    await client.stop();
  });

  it("exhausted reconnect attempts degrade to unavailable with exponential backoff", async () => {
    const { state, options } = harness();
    const client = createEventStreamClient({
      ...options,
      fetchFn: () => sseResponse(emitThenError(new Error("down"))),
    });
    client.start();
    await vi.waitFor(() => expect(client.status).toBe("unavailable"), {
      timeout: 2000,
    });
    // Exponential backoff capped at maxMs, one sleep per retried attempt.
    expect(state.sleeps).toEqual([100, 200, 400]);
    expect(state.calls).toEqual([]);
    await client.stop();
  });
});
