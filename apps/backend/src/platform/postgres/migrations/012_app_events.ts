import { sql, type Kysely } from "kysely";

// app_events: the single append-only application event stream (contract §6
// row 12, owner: events; contract §11 SSE with durable sequence).
//
// - `sequence` is the durable SSE cursor (Last-Event-ID). Identity values are
//   assigned inside the writing transaction, so the event store serializes
//   writers with a transaction-scoped advisory lock: commit order always
//   matches sequence order and consumers never observe a gap.
// - `payload` is JSONB constrained to the contract allowlist by the write
//   path (assertSafeEventPayload); it never holds secrets, capabilities, or
//   raw transcripts.
// - No UPDATE/DELETE path exists in the application; retention v1 keeps all
//   rows (see the PKG-022 receipt).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("app_events")
    .addColumn("sequence", sql`bigint generated always as identity`, (col) =>
      col.primaryKey(),
    )
    .addColumn("event_id", "uuid", (col) => col.notNull().unique())
    .addColumn("event_type", "text", (col) => col.notNull())
    .addColumn("occurred_at", "timestamptz", (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn("payload", "jsonb", (col) => col.notNull())
    .addCheckConstraint(
      "app_events_event_type_nonempty",
      sql`length(event_type) > 0`,
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("app_events").execute();
}
