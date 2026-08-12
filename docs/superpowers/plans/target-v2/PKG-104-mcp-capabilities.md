# PKG-104 — Run-scoped MCP capabilities

**Type:** AFK

**Blocked by:** PKG-100, PKG-101

**Coverage source:** `REQ-007=AC1`; `REQ-014=AC1..AC6`
**Outcome:** agents invocan sólo operations autorizadas mediante MCP
Streamable HTTP derivado del mismo registry que HTTP.

## What to build

- `/mcp` Streamable HTTP.
- Capability firmada con project, role, conversation/attempt, operation IDs,
  grant/version y expiry.
- Mint/revoke/validate application services.
- MCP tool list/input/output derivados de Operation Registry.
- MCP call invoca application operation, no repositories.
- Pagination/output limits/redaction.
- Tool-call receipt seguro en job/app events.
- Contract test HTTP↔MCP schema/authority equality.

Capabilities son stateless; revocación se deriva de grant/attempt state. No
tabla de tokens.

## Write scope

- `apps/backend/src/modules/mcp/`;
- `packages/contracts/src/mcp/`;
- MCP contract/security tests.

## Acceptance criteria

- `PKG-104-AC1`: registry operation delegable aparece igual en HTTP/MCP.
- `PKG-104-AC2`: human-required sólo crea proposal; no ejecuta.
- `PKG-104-AC3`: wrong project/role/attempt/expired/revoked devuelve 403.
- `PKG-104-AC4`: agent no puede enumerar operations fuera de capability.
- `PKG-104-AC5`: output limit/redaction impiden secret/raw transcript.
- `PKG-104-AC6`: MCP no importa Postgres repositories.

## Stop conditions

- Necesita duplicar schemas/policy.
- Requiere guardar bearer token crudo.
- MCP decide job/task lifecycle.

## Completion receipt additions

Capability claims, signing/rotation mechanism, tool catalog y security matrix.
