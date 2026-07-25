import {
  assertSafeEventPayload,
  assertSafeEventType,
  type AppEvent,
} from "@sv-playbook/contracts/events";
import {
  sql,
  type GeneratedAlways,
  type Kysely,
  type Transaction,
} from "kysely";

// Kysely view of the app_events table (migration 012). Authored here, in the
// events platform module; the global DatabaseSchema in
// platform/postgres/connection.ts references this shape (single source).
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
type EventExecutor<DB extends AppEventsSchema> =
  | Kysely<DB>
  | Transaction<DB>;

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
    // pg returns int8 as string. Number() is exact up to 2^53-1 events
    // (~285 million years at 1000 events/second); declared as a residual
    // risk in the PKG-022 receipt, not a v1 concern.
    sequence: Number(row.sequence),
    eventId: row.event_id,
    eventType: row.event_type,
    occurredAt: row.occurred_at.toISOString(),
    payload: row.payload as Record<string, unknown>,
  };
}

// Transaction-scoped advisory lock that serializes event-stream writers.
// Identity sequences are assigned at insert time, not commit time; without
// this lock two concurrent transactions could commit out of sequence order
// and a consumer reading `sequence > cursor` could skip an event forever.
// Taking the lock before the mutation makes commit order match sequence
// order, so a committed max sequence N implies every sequence <= N is
// committed (the catch-up/live gap-freedom invariant).
const APP_EVENTS_WRITER_LOCK_ID = sql`727022`;

// Kysely schema types are invariant: a Kysely over the integrated
// DatabaseSchema is NOT assignable to Kysely<AppEventsSchema>, and the query
// builder cannot resolve insert/select shapes over an unresolved generic.
// The query helpers below are therefore typed on the concrete events slice,
// and the generic entry points narrow the executor exactly once, here —
// this private function replaces the exported asEventDatabase seam
// (PKG-029). It is sound: the executor is the same pg connection/transaction;
// only the compile-time table view changes.
type ConcreteExecutor = Kysely<AppEventsSchema> | Transaction<AppEventsSchema>;

function asConcreteExecutor<DB extends AppEventsSchema>(
  db: EventExecutor<DB>,
): ConcreteExecutor {
  return db as unknown as ConcreteExecutor;
}

async function takeEventWriterLock(db: ConcreteExecutor): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(${APP_EVENTS_WRITER_LOCK_ID})`.execute(
    db,
  );
}

async function insertAppEventLocked(
  db: ConcreteExecutor,
  event: NewAppEvent,
): Promise<AppEvent> {
  // Both guards run on the write path, inside the caller's transaction when
  // there is one: a rejected event aborts it and rolls the mutation back
  // with the event.
  assertSafeEventType(event.eventType);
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

// Inserts one event under the writer advisory lock. EVERY write path goes
// through the lock — a bare insertAppEvent without it would silently break
// the gapless invariant when composed with other statements (review D1/D2).
// Given a bare database handle it opens its own transaction so the
// transaction-scoped lock covers the insert.
export async function insertAppEvent<DB extends AppEventsSchema>(
  db: EventExecutor<DB>,
  event: NewAppEvent,
): Promise<AppEvent> {
  if (db.isTransaction) {
    await takeEventWriterLock(asConcreteExecutor(db));
    return insertAppEventLocked(asConcreteExecutor(db), event);
  }
  return (db as Kysely<DB>).transaction().execute(async (trx) => {
    await takeEventWriterLock(asConcreteExecutor(trx));
    return insertAppEventLocked(asConcreteExecutor(trx), event);
  });
}

export async function listAppEventsAfter<DB extends AppEventsSchema>(
  db: EventExecutor<DB>,
  afterSequence: number,
  limit: number,
): Promise<AppEvent[]> {
  const rows = await asConcreteExecutor(db)
    .selectFrom("app_events")
    .select(["sequence", "event_id", "event_type", "occurred_at", "payload"])
    .where("sequence", ">", sql<string>`${afterSequence}`)
    .orderBy("sequence", "asc")
    .limit(limit)
    .execute();
  return rows.map(toAppEvent);
}

// The mutation+event transaction helper (PKG-022). The callback performs the
// business mutation; the event is appended in the SAME transaction, after
// the mutation, so both commit or both roll back. Payload and event-type
// validation happen inside the transaction as well, so a rejected event also
// rolls back the mutation.
//
// Generic over any schema that includes app_events (PKG-029 merged the S0
// tables into the global DatabaseSchema, so module mutations type their own
// tables directly on the callback transaction — no casts).
export async function withMutationAndEvent<
  T,
  DB extends AppEventsSchema = AppEventsSchema,
>(
  db: Kysely<DB>,
  event: NewAppEvent,
  mutate: (trx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await takeEventWriterLock(asConcreteExecutor(trx));
    const result = await mutate(trx);
    await insertAppEventLocked(asConcreteExecutor(trx), event);
    return result;
  });
}
