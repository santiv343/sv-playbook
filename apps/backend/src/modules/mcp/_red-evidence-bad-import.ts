// RED evidence fixture: this file contains a forbidden repository import
// that the old per-file-allowlist gate would have missed (because the
// same file also imports from "@sv-playbook/contracts"). The new per-import
// gate MUST detect this import and fail.
// Delete this file for GREEN.
import { contracts } from "@sv-playbook/contracts";
import { query } from "../infrastructure/postgres-repo.js";

export const result = query("SELECT 1");
