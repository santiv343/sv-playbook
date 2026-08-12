# PKG-022 — Resumable application event stream

**Type:** AFK

**Blocked by:** PKG-010

**Coverage source:** `REQ-006=AC1..AC6`
**Outcome:** backend persiste eventos seguros y frontend reanuda SSE por
sequence sin huecos ni duplicados.

## What to build

- Tabla append-only `app_events` (migration prefix `012`).
- Transaction helper para mutación + event en la misma transaction.
- `GET /api/events` plugin con `Last-Event-ID`.
- Cursor/sequence estable; catch-up DB seguido de live stream.
- Keepalive no cuenta como product progress.
- Payload allowlist; nunca secret, capability o raw transcript.
- Frontend event client con reconnect/backoff/dedup y connection status.
- `HumanSessionAuthorizer` port inyectable; PKG-029 conecta PKG-020.

## Write scope

- `apps/backend/src/platform/events/`;
- `apps/frontend/src/shared/events/`;
- `packages/contracts/src/events/`;
- migration `012_*`;
- tests propios.

No editar auth ni composition roots.

## Acceptance criteria

- `PKG-022-AC1`: event y mutación rollbackean juntos.
- `PKG-022-AC2`: reconnect desde sequence N entrega N+1 una sola vez.
- `PKG-022-AC3`: evento durante catch-up no se pierde.
- `PKG-022-AC4`: cliente tolera disconnect y muestra degraded.
- `PKG-022-AC5`: redaction test impide campos prohibidos.
- `PKG-022-AC6`: conexión no autorizada falla usando fake authorizer.

## Stop conditions

- Necesita WebSocket/broker.
- Propone otro event stream por módulo.
- No puede cerrar race catch-up→live sin pérdida.

## Completion receipt additions

Ordering model, retention inicial, reconnect trace y lista de campos
prohibidos.
