import { insertAppEvent } from "../../../platform/events/event-store.js";
import type { Database } from "../../../platform/postgres/connection.js";
import type { AuthorityRunner } from "../application/authority-service.js";

// Production transaction runner for the authority service (PKG-100):
// everything a use case does — proposal row lock, decision, operation
// execution, and every emitted event — commits or rolls back in ONE
// transaction. Event emission goes through PKG-022's insertAppEvent, which
// takes the app-events writer advisory lock (re-entrant within this
// transaction) and enforces the payload allowlist on the write path.
export function createPostgresAuthorityRunner(db: Database): AuthorityRunner {
  return {
    run: (mutate) =>
      db.transaction().execute(async (trx) => {
        const emit = async (event: {
          eventType: string;
          payload: Record<string, unknown>;
        }): Promise<void> => {
          await insertAppEvent(trx, event);
        };
        return mutate({ exec: trx, emit });
      }),
  };
}
