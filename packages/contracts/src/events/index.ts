import { z } from "zod";

// Application event stream contracts (PKG-022). Single authored source for
// the shape of events served by GET /api/events, the payload safety
// allowlist enforced on the write path, and the problem types the stream
// endpoint emits. Backend validates on insert and serializes with these
// schemas; the frontend client parses with them.

export const appEventSchema = z.object({
  sequence: z.number().int().positive(),
  eventId: z.uuid(),
  eventType: z
    .string()
    .min(1)
    .refine((value) => !hasControlCharacter(value), {
      message: "event type must not contain control characters",
    }),
  occurredAt: z.iso.datetime(),
  payload: z.record(z.string(), z.unknown()),
});
export type AppEvent = z.infer<typeof appEventSchema>;

// The event type is interpolated raw into the SSE frame (`event: <type>`).
// A control character (CR/LF above all) would let a writer forge extra
// id:/event:/data: lines on the wire — the same injection class the payload
// allowlist closes. The write path rejects control characters (C0 range and
// DEL) before the event can persist.
function hasControlCharacter(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export class UnsafeEventTypeError extends Error {
  readonly eventType: string;

  constructor(eventType: string) {
    super("unsafe event type: empty or contains control characters");
    this.name = "UnsafeEventTypeError";
    this.eventType = eventType;
  }
}

export function assertSafeEventType(eventType: string): void {
  if (eventType.length === 0 || hasControlCharacter(eventType)) {
    throw new UnsafeEventTypeError(eventType);
  }
}

// Problem type URNs emitted by the event stream endpoint. Authored once
// here (the health PROBLEM_TYPES catalog belongs to PKG-010; the slice
// integration package may consolidate them into one registry).
export const EVENTS_PROBLEM_TYPES = {
  unauthorized: "urn:sv-playbook:problem:events-unauthorized",
  invalidCursor: "urn:sv-playbook:problem:events-invalid-cursor",
} as const;
export type EventsProblemType =
  (typeof EVENTS_PROBLEM_TYPES)[keyof typeof EVENTS_PROBLEM_TYPES];

// Forbidden payload fields (the receipt lists this exact set). An event
// payload must never carry secrets, credentials, capabilities, or raw
// provider transcripts. Matching is structural: keys are normalized
// (lowercase, separators removed) and rejected when they equal or contain a
// forbidden entry, so `apiToken`, `raw_transcript`, `PRIVATE-KEY` are all
// caught. Identifiers (taskId, sessionId) are values, not secrets, and stay
// allowed.
export const FORBIDDEN_EVENT_PAYLOAD_FIELDS = [
  "secret",
  "password",
  "token",
  "api-key",
  "cookie",
  "credential",
  "capability",
  "authorization",
  "private-key",
  "connection-string",
  "transcript",
  "raw-output",
] as const;

const NORMALIZED_FORBIDDEN = FORBIDDEN_EVENT_PAYLOAD_FIELDS.map((field) =>
  normalizeKey(field),
);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[-_\s]/g, "");
}

export class UnsafeEventPayloadError extends Error {
  readonly field: string;
  readonly path: string;

  constructor(field: string, path: string, reason: string) {
    super(`unsafe event payload at ${path}: ${reason}`);
    this.name = "UnsafeEventPayloadError";
    this.field = field;
    this.path = path;
  }
}

// Validates the payload allowlist on the write path. Allowed values are
// exactly the JSON domain: string, finite number, boolean, null, plain
// objects, and arrays thereof. Anything else (Date, function, undefined,
// class instance) and any forbidden key throws UnsafeEventPayloadError.
export function assertSafeEventPayload(payload: unknown): void {
  if (!isPlainObject(payload)) {
    throw new UnsafeEventPayloadError(
      "(root)",
      "payload",
      "the payload must be a plain JSON object",
    );
  }
  assertSafeValue(payload, "payload");
}

function assertSafeValue(value: unknown, path: string): void {
  if (value === null) return;
  if (typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new UnsafeEventPayloadError("(value)", path, "non-finite number");
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSafeValue(item, `${path}[${index}]`));
    return;
  }
  if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      const normalized = normalizeKey(key);
      const forbidden = NORMALIZED_FORBIDDEN.find(
        (entry) => normalized === entry || normalized.includes(entry),
      );
      if (forbidden !== undefined) {
        const field =
          FORBIDDEN_EVENT_PAYLOAD_FIELDS[
            NORMALIZED_FORBIDDEN.indexOf(forbidden)
          ]!;
        throw new UnsafeEventPayloadError(
          field,
          `${path}.${key}`,
          `forbidden field "${key}"`,
        );
      }
      assertSafeValue(item, `${path}.${key}`);
    }
    return;
  }
  throw new UnsafeEventPayloadError(
    "(value)",
    path,
    `value of type ${typeof value} is not JSON-safe`,
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
