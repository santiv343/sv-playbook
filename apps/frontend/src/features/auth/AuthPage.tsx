import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  fetchSession,
  submitBootstrap,
  submitLogout,
  type SessionResult,
} from "./auth-api.js";
import { deriveAuthView } from "./auth-view-model.js";
import { AuthStatusView } from "./AuthStatusView.js";

// Auth feature page (PKG-020). PKG-029 wires the route; this page is the
// self-contained bootstrap/session-expired/logout flow. After logout the
// session query is invalidated, the refetch comes back no-session and the
// view returns to bootstrap-required (AC5).

export const SESSION_QUERY_KEY = ["auth", "session"] as const;

function bootstrapErrorMessage(reason: string): string {
  switch (reason) {
    case "invalid-bootstrap-token":
      return "The bootstrap token is invalid or was already used.";
    case "invalid-origin":
      return "This origin is not allowed to start a session.";
    case "unavailable":
      return "The backend is not reachable.";
    default:
      return "Could not start a session.";
  }
}

export function AuthPage() {
  const queryClient = useQueryClient();
  const session = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: fetchSession,
    retry: false,
  });

  const bootstrap = useMutation({
    mutationFn: submitBootstrap,
    onSuccess: (result) => {
      if (result.ok) {
        const next: SessionResult = result;
        queryClient.setQueryData(SESSION_QUERY_KEY, next);
      }
    },
  });

  const logout = useMutation({
    mutationFn: submitLogout,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY }),
  });

  const view = deriveAuthView({ status: session.status, data: session.data });
  const bootstrapResult = bootstrap.data;
  const errorMessage =
    bootstrapResult && !bootstrapResult.ok
      ? bootstrapErrorMessage(bootstrapResult.reason)
      : null;

  return (
    <AuthStatusView
      view={view}
      pending={bootstrap.isPending || logout.isPending}
      errorMessage={errorMessage}
      onSubmitToken={(token) => bootstrap.mutate(token)}
      onLogout={() => logout.mutate()}
    />
  );
}
