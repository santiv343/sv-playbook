import {
  EVENTS_PROBLEM_TYPES,
  type AppEvent,
} from "@sv-playbook/contracts/events";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";

import { sendProblem } from "../http/problem.js";
import type { HumanSessionAuthorizer } from "./authorizer.js";
import {
  listAppEventsAfter,
  type AppEventsSchema,
} from "./event-store.js";

export interface EventStreamRouteDeps<DB extends AppEventsSchema> {
  readonly db: Kysely<DB>;
  readonly authorizer: HumanSessionAuthorizer;
  // Injectable cadence knobs; production defaults below, tests go faster.
  readonly pollIntervalMs?: number;
  readonly keepaliveMs?: number;
  readonly batchSize?: number;
}

const DEFAULT_POLL_INTERVAL_MS = 500;
const DEFAULT_KEEPALIVE_MS = 15_000;
const DEFAULT_BATCH_SIZE = 500;
// Hint for native EventSource clients; the shared frontend client owns its
// own backoff and ignores this.
const CLIENT_RETRY_HINT_MS = 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Cursor precedence: the standard Last-Event-ID header wins; the query
// parameter exists for clients that cannot set headers.
function parseCursor(request: FastifyRequest): number | null {
  const raw =
    request.headers["last-event-id"] ??
    (request.query as Record<string, unknown>)["lastEventId"];
  if (raw === undefined) return 0;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const cursor = Number(value);
  return Number.isSafeInteger(cursor) ? cursor : null;
}

function formatSseEvent(event: AppEvent): string {
  return `id: ${event.sequence}\nevent: ${event.eventType}\ndata: ${JSON.stringify(event)}\n\n`;
}

// GET /api/events (contract §11). Resumable SSE: catch-up reads
// `sequence > cursor` from Postgres and the live phase re-runs the same
// query, so the catch-up→live transition cannot skip or replay an event —
// anything committed after the last delivered sequence is delivered exactly
// once by the next poll. Keepalives are SSE comments, never product events.
export function registerEventStreamRoutes<DB extends AppEventsSchema>(
  app: FastifyInstance,
  deps: EventStreamRouteDeps<DB>,
): void {
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const keepaliveMs = deps.keepaliveMs ?? DEFAULT_KEEPALIVE_MS;
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;

  app.get("/api/events", async (request, reply) => {
    const authorization = await deps.authorizer.authorizeSession({
      cookieHeader: request.headers.cookie,
      authorizationHeader: request.headers.authorization,
    });
    if (!authorization.authorized) {
      return sendProblem(reply, {
        type: EVENTS_PROBLEM_TYPES.unauthorized,
        title: "Unauthorized",
        status: 401,
        detail: "A valid human session is required to open the event stream.",
        observedAt: new Date().toISOString(),
      });
    }

    const cursor = parseCursor(request);
    if (cursor === null) {
      return sendProblem(reply, {
        type: EVENTS_PROBLEM_TYPES.invalidCursor,
        title: "Invalid cursor",
        status: 422,
        detail: "Last-Event-ID must be a non-negative integer sequence.",
        observedAt: new Date().toISOString(),
      });
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    reply.raw.write(`retry: ${CLIENT_RETRY_HINT_MS}\n\n`);

    let closed = false;
    request.raw.on("close", () => {
      closed = true;
    });

    let current = cursor;
    let lastWriteAt = Date.now();
    try {
      while (!closed) {
        const events = await listAppEventsAfter(deps.db, current, batchSize);
        for (const event of events) {
          if (closed) break;
          reply.raw.write(formatSseEvent(event));
          current = event.sequence;
          lastWriteAt = Date.now();
        }
        if (!closed && Date.now() - lastWriteAt >= keepaliveMs) {
          // SSE comment: keeps proxies/clients alive without ever counting
          // as product progress.
          reply.raw.write(`: keepalive\n\n`);
          lastWriteAt = Date.now();
        }
        await sleep(pollIntervalMs);
      }
    } catch (error) {
      // A store failure must not hang the client: close the stream so the
      // client reconnects from its durable cursor (degraded, not lost).
      request.log.warn({ err: error }, "event stream poll failed; closing");
    }
    reply.raw.end();
    return reply;
  });
}
