import type { WorkspaceStatus } from "@sv-playbook/contracts/delivery/workspaces";

// Workspace lifecycle (PKG-300): provisioning -> active -> (preserved |
// cleaning -> cleaned | cleanup-failed). A retry that reuses the SAME
// workspace stays in `active`; cleanup is only attempted from `active` or
// `preserved`. `cleanup-failed` is a typed dead end that keeps the row for
// manual/automated follow-up (PRINCIPLE-010 — never silently drop it).

export const WORKSPACE_TRANSITIONS: Record<
  WorkspaceStatus,
  readonly WorkspaceStatus[]
> = {
  provisioning: ["active", "cleanup-failed"],
  active: ["preserved", "cleaning"],
  preserved: ["cleaning"],
  cleaning: ["cleaned", "cleanup-failed"],
  cleaned: [],
  "cleanup-failed": ["cleaning"],
};

export class IllegalWorkspaceTransitionError extends Error {
  constructor(from: WorkspaceStatus, to: WorkspaceStatus) {
    super(`illegal workspace transition: ${from} -> ${to}`);
    this.name = "IllegalWorkspaceTransitionError";
  }
}

export function assertLegalWorkspaceTransition(
  from: WorkspaceStatus,
  to: WorkspaceStatus,
): void {
  if (!WORKSPACE_TRANSITIONS[from].includes(to)) {
    throw new IllegalWorkspaceTransitionError(from, to);
  }
}
