import {
  assertSafeEventPayload,
  type AppEvent,
} from "@sv-playbook/contracts/events";
import {
  sql,
  type GeneratedAlways,
  type Kysely,
  type Transaction,
} from "kysely";

// Kysely view of the app_events table (migration 012). Authored here, in the
// events platform module; the slice integration package adds it to the
// global DatabaseSchema in platform/postgres/connection.ts.
export interface AppEventsTable {
  // pg returns int8 as string; the store converts to number at the boundary.
  sequence: GeneratedAlways<string>;
  event_id: string;
  event_type: string;
  occurred_at: GeneratedAlways<Date>;
  payload: unknown;
}

export interface AppEventsSchema {
  app_events: AppEventsTable;
}

export type EventDatabase = Kysely<AppEventsSchema>;
type EventExecutor = Kysely<AppEventsSchema> | Transaction<AppEventsSchema>;

// Until the integration package extends DatabaseSchema with app_events, the
// global Database type does not know the table. This single, explicit cast
// is the adapter; once the schema includes app_events it becomes a no-op.
export function asEventDatabase<DB>(db: Kysely<DB>): EventDatabase {
  return db as unknown as EventDatabase;
}

export interface NewAppEvent {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
  readonly eventId?: string;
}

function toAppEvent(row: {
  sequence: string;
  event_id: string;
  event_type: string;
  occurred_at: Date;
  payload: unknown;
}): AppEvent {
  return {
    sequence: Number(row.sequence),
    eventId: row.event_id,
    eventType: row.event_type,
    occurredAt: row.occurred_at.toISOString(),
    payload: row.payload as Record<string, unknown>,
  };
}

// Inserts one event. The payload allowlist is enforced here, on the write
// path: a forbidden field throws UnsafeEventPayloadError, which aborts any
// enclosing transaction (mutation and event roll back together).
export async function insertAppEvent(
  db: EventExecutor,
  event: NewAppEvent,
): Promise<AppEvent> {
  assertSafeEventPayload(event.payload);
  const row = await db
    .insertInto("app_events")
    .values({
      event_id: event.eventId ?? crypto.randomUUID(),
      event_type: event.eventType,
      payload: JSON.stringify(event.payload),
    })
    .returning(["sequence", "event_id", "event_type", "occurred_at", "payload"])
    .executeTakeFirstOrThrow();
  return toAppEvent(row);
}

export async function listAppEventsAfter(
  db: EventExecutor,
  afterSequence: number,
  limit: number,
): Promise<AppEvent[]> {
  const rows = await db
    .selectFrom("app_events")
    .select(["sequence", "event_id", "event_type", "occurred_at", "payload"])
    .where("sequence", ">", sql<string>`${afterSequence}`)
    .orderBy("sequence", "asc")
    .limit(limit)
    .execute();
  return rows.map(toAppEvent);
}

// Transaction-scoped advisory lock that serializes event-stream writers.
// Identity sequences are assigned at insert time, not commit time; without
// this lock two concurrent transactions could commit out of sequence order
// and a consumer reading `sequence > cursor` could skip an event forever.
// Taking the lock before the mutation makes commit order match sequence
// order, so a committed max sequence N implies every sequence <= N is
// committed (the catch-up/live gap-freedom invariant).
const APP_EVENTS_WRITER_LOCK_ID = sql`727022`;

// The mutation+event transaction helper (PKG-022). The callback performs the
// business mutation; the event is appended in the SAME transaction, after
// the mutation, so both commit or both roll back. Payload validation happens
// inside the transaction as well, so a rejected payload also rolls back the
// mutation.
//
// The transaction is typed over AppEventsSchema only; the integration
// package that merges app_events into the global DatabaseSchema decides how
// module mutations type their own tables inside the callback (raw sql works
// regardless).
export async function withMutationAndEvent<T>(
  db: EventDatabase,
  event: NewAppEvent,
  mutate: (trx: Transaction<AppEventsSchema>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(${APP_EVENTS_WRITER_LOCK_ID})`.execute(
      trx,
    );
    const result = await mutate(trx);
    await insertAppEvent(trx, event);
    return result;
  });
}
