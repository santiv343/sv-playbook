import type { SessionResult } from "./auth-api.js";

// View-model derivation for the auth feature (PKG-020). Pure and testable
// without a QueryClient, mirroring the health feature pattern. Invariants:
// - unavailable (backend unreachable or untyped failure) never renders as
//   authenticated;
// - bootstrap-required and session-expired are distinct states: the first
//   means "no session yet", the second "there was one and it is gone";
// - after logout the refetched session comes back no-session, so the UI
//   lands on bootstrap-required again (AC5).

export interface SessionQueryState {
  status: "pending" | "error" | "success";
  data?: SessionResult | undefined;
}

export type AuthViewModel =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "bootstrap-required" }
  | { kind: "session-expired" }
  | { kind: "active"; expiresAt: string };

export function deriveAuthView(session: SessionQueryState): AuthViewModel {
  if (session.status === "pending") {
    return { kind: "loading" };
  }
  if (session.status === "error" || !session.data) {
    return { kind: "unavailable" };
  }
  if (session.data.ok) {
    return { kind: "active", expiresAt: session.data.session.expiresAt };
  }
  switch (session.data.reason) {
    case "no-session":
      return { kind: "bootstrap-required" };
    case "session-expired":
      return { kind: "session-expired" };
    default:
      // invalid-bootstrap-token / invalid-origin / invalid-request on a
      // plain session fetch, or an unavailable backend.
      return { kind: "unavailable" };
  }
}
