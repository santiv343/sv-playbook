import { sql, type Kysely } from "kysely";

// PKG-102 (conversations): conversations + conversation_messages — schema
// manifest rows #4 and #5 (contract §6).
//
// Invariants at the storage layer (no JSONB-hidden rules):
// - a conversation belongs to exactly one project (FK) and records the human
//   session that opened it (reference by value; no FK to human_sessions —
//   the cross-module boundary decision inherited from PKG-021, see the
//   PKG-029 receipt follow-up);
// - message provenance is closed per kind by CHECK: a human row carries
//   author_session_id and nothing else, an agent row its role (and optional
//   attempt), a tool row its tool identity — an agent/tool row can never be
//   attributed to the human (AC4, mechanical);
// - (conversation_id, position) is the primary key: positions are gapless
//   per conversation (assigned by the application inside the serialized
//   append transaction) and rebuild the exact order after any restart (AC3);
// - (conversation_id, client_message_id) is unique: the idempotency key for
//   append retries (AC2). NULLs stay distinct — agent/tool appends without a
//   client ID are never deduplicated accidentally;
// - context_sources is a JSON array of typed references (contract §9
//   authorities), never a hiding place for constraints — the element shape
//   is validated by the contracts schema at the boundary;
// - conversation_messages is append-only: a trigger rejects UPDATE/DELETE.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("conversations")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("project_id", "uuid", (col) =>
      col.notNull().references("projects.id"),
    )
    .addColumn("title", "text", (col) => col.notNull())
    .addColumn("created_by_session_id", "uuid", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .execute();

  await db.schema
    .createTable("conversation_messages")
    .addColumn("conversation_id", "uuid", (col) =>
      col.notNull().references("conversations.id"),
    )
    .addColumn("position", "bigint", (col) => col.notNull())
    .addColumn("id", "uuid", (col) => col.notNull())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("author_session_id", "uuid")
    .addColumn("agent_role", "text")
    .addColumn("agent_attempt_id", "uuid")
    .addColumn("tool_name", "text")
    .addColumn("tool_call_id", "text")
    .addColumn("client_message_id", "text")
    .addColumn("content", "text", (col) => col.notNull())
    .addColumn("context_digest", "text")
    .addColumn("context_sources", "jsonb", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addPrimaryKeyConstraint("conversation_messages_pk", [
      "conversation_id",
      "position",
    ])
    .execute();

  await sql`
    ALTER TABLE conversations
    ADD CONSTRAINT conversations_title_check CHECK (length(title) > 0)
  `.execute(db);
  await sql`
    CREATE INDEX conversations_project_idx ON conversations (project_id)
  `.execute(db);

  await sql`
    ALTER TABLE conversation_messages
    ADD CONSTRAINT conversation_messages_id_unique UNIQUE (id)
  `.execute(db);
  await sql`
    ALTER TABLE conversation_messages
    ADD CONSTRAINT conversation_messages_client_id_unique
    UNIQUE (conversation_id, client_message_id)
  `.execute(db);
  await sql`
    ALTER TABLE conversation_messages
    ADD CONSTRAINT conversation_messages_position_check CHECK (position >= 1)
  `.execute(db);
  await sql`
    ALTER TABLE conversation_messages
    ADD CONSTRAINT conversation_messages_kind_check
    CHECK (kind IN ('human', 'agent', 'tool'))
  `.execute(db);
  // Closed provenance per kind (AC4): exactly the fields of the kind's
  // variant may be set; everything else must be NULL.
  await sql`
    ALTER TABLE conversation_messages
    ADD CONSTRAINT conversation_messages_provenance_check
    CHECK (
      (kind = 'human'
        AND author_session_id IS NOT NULL
        AND agent_role IS NULL AND agent_attempt_id IS NULL
        AND tool_name IS NULL AND tool_call_id IS NULL)
      OR (kind = 'agent'
        AND agent_role IS NOT NULL
        AND author_session_id IS NULL
        AND tool_name IS NULL AND tool_call_id IS NULL)
      OR (kind = 'tool'
        AND tool_name IS NOT NULL AND tool_call_id IS NOT NULL
        AND author_session_id IS NULL
        AND agent_role IS NULL AND agent_attempt_id IS NULL)
    )
  `.execute(db);
  await sql`
    ALTER TABLE conversation_messages
    ADD CONSTRAINT conversation_messages_content_check
    CHECK (length(content) > 0)
  `.execute(db);
  await sql`
    ALTER TABLE conversation_messages
    ADD CONSTRAINT conversation_messages_context_digest_check
    CHECK (context_digest IS NULL OR context_digest ~ '^[0-9a-f]{64}$')
  `.execute(db);
  await sql`
    ALTER TABLE conversation_messages
    ADD CONSTRAINT conversation_messages_context_sources_check
    CHECK (jsonb_typeof(context_sources) = 'array')
  `.execute(db);

  // Append-only, mechanically: durable history is never rewritten (§9).
  await sql`
    CREATE FUNCTION conversation_messages_append_only() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'conversation_messages is append-only';
    END;
    $$
  `.execute(db);
  await sql`
    CREATE TRIGGER conversation_messages_append_only
    BEFORE UPDATE OR DELETE ON conversation_messages
    FOR EACH ROW EXECUTE FUNCTION conversation_messages_append_only()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    DROP TRIGGER IF EXISTS conversation_messages_append_only
    ON conversation_messages
  `.execute(db);
  await sql`
    DROP FUNCTION IF EXISTS conversation_messages_append_only
  `.execute(db);
  await db.schema.dropTable("conversation_messages").execute();
  await db.schema.dropTable("conversations").execute();
}
