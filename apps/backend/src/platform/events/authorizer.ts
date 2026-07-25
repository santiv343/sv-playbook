// Injectable port for human-session authorization of the event stream
// (PKG-022). PKG-020 owns human sessions; PKG-029 wires the real adapter.
// The port receives only the raw credential-bearing headers and returns a
// typed decision — it never sees the database or the reply, and the endpoint
// never interprets sessions itself.
export interface SessionCredentials {
  readonly cookieHeader: string | undefined;
  readonly authorizationHeader: string | undefined;
}

export type SessionAuthorization =
  | { readonly authorized: true; readonly sessionId: string }
  | { readonly authorized: false };

export interface HumanSessionAuthorizer {
  authorizeSession(
    credentials: SessionCredentials,
  ): Promise<SessionAuthorization>;
}
