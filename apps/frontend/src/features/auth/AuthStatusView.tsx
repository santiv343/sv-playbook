import type { AuthViewModel } from "./auth-view-model.js";
import { BootstrapForm } from "./BootstrapForm.js";

// Presentational auth states (PKG-020). Every state carries a distinct
// data-auth-state; the active state shows only session metadata (expiry) —
// never the session token, which the browser holds in an HttpOnly cookie.
export interface AuthStatusViewProps {
  view: AuthViewModel;
  pending: boolean;
  errorMessage: string | null;
  onSubmitToken: (token: string) => void;
  onLogout: () => void;
}

export function AuthStatusView({
  view,
  pending,
  errorMessage,
  onSubmitToken,
  onLogout,
}: AuthStatusViewProps) {
  switch (view.kind) {
    case "loading":
      return <div data-auth-state="loading">Checking session…</div>;
    case "unavailable":
      return (
        <div data-auth-state="unavailable">
          Session status unavailable. The backend is not reachable.
        </div>
      );
    case "bootstrap-required":
      return (
        <div data-auth-state="bootstrap-required">
          <p>Enter the one-use bootstrap token to start your session.</p>
          <BootstrapForm
            pending={pending}
            errorMessage={errorMessage}
            onSubmitToken={onSubmitToken}
          />
        </div>
      );
    case "session-expired":
      return (
        <div data-auth-state="session-expired">
          <p>Your session expired or was revoked. Bootstrap again.</p>
          <BootstrapForm
            pending={pending}
            errorMessage={errorMessage}
            onSubmitToken={onSubmitToken}
          />
        </div>
      );
    case "active":
      return (
        <div data-auth-state="active">
          <p>
            Session active until <time>{view.expiresAt}</time>.
          </p>
          <button
            type="button"
            data-auth-action="logout"
            disabled={pending}
            onClick={onLogout}
          >
            Log out
          </button>
        </div>
      );
  }
}
