import { Kysely, PostgresDialect, sql } from "kysely";
import pg from "pg";

import type { ArtifactsTable } from "../../modules/artifacts/infrastructure/artifacts-database.js";
import type {
  DelegationGrantsTable,
  HumanProposalsTable,
} from "../../modules/authority/infrastructure/authority-database.js";
import type {
  ConversationMessagesTable,
  ConversationsTable,
} from "../../modules/conversations/infrastructure/conversations-database.js";
import type { HumanSessionsTable } from "../../modules/identity/infrastructure/identity-database.js";
import type { JobsDatabaseSchema } from "../../modules/jobs/infrastructure/jobs-database.js";
import type {
  IntentVersionsTable,
  ProjectsTable,
} from "../../modules/projects/infrastructure/projects-database.js";
import type {
  SprintsTable,
  TaskDependenciesTable,
  TasksTable,
} from "../../modules/tasks/infrastructure/tasks-database.js";
import type { AppEventsTable } from "../events/event-store.js";

// The integrated application schema (contract §6 budget). Each table shape
// is authored exactly once, in the module that owns the table; this schema
// only references those shapes (PKG-029 merged the S0 tables — the former
// asIdentityDb / asEventDatabase / asProjectsDatabase casts are gone;
// PKG-101 added the jobs tables and PKG-102 the conversations tables the
// same way).
export interface DatabaseSchema extends JobsDatabaseSchema {
  human_sessions: HumanSessionsTable;
  app_events: AppEventsTable;
  projects: ProjectsTable;
  intent_versions: IntentVersionsTable;
  delegation_grants: DelegationGrantsTable;
  human_proposals: HumanProposalsTable;
  conversations: ConversationsTable;
  conversation_messages: ConversationMessagesTable;
  artifacts: ArtifactsTable;
  sprints: SprintsTable;
  tasks: TasksTable;
  task_dependencies: TaskDependenciesTable;
}

export type Database = Kysely<DatabaseSchema>;

// Short connect timeout so readiness checks fail fast instead of hanging
// when Postgres is down.
const CONNECTION_TIMEOUT_MS = 2000;

export function createDatabase(databaseUrl: string): Database {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 5,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
  });
  // pg emits 'error' on idle pool clients when the server drops their
  // connection (e.g. postgres stops). Without a listener the event crashes
  // the process and takes liveness down with it (caught by PKG-010-AC1
  // evidence). The pool discards the dead client; the next query reconnects.
  pool.on("error", () => {});
  return new Kysely<DatabaseSchema>({
    dialect: new PostgresDialect({ pool }),
  });
}

export async function checkDatabaseReachable(db: Database): Promise<boolean> {
  try {
    await sql`SELECT 1`.execute(db);
    return true;
  } catch {
    return false;
  }
}

export async function destroyDatabase(db: Database): Promise<void> {
  await db.destroy();
}
