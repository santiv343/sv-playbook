# PKG-100 — Operation authority, delegation and human proposals

**Type:** AFK

**Blocked by:** PKG-029

**Coverage source:** `REQ-007=AC1`; `REQ-008=AC2..AC5`;
`REQ-009=AC2..AC6`
**Outcome:** una sola definición gobierna schemas/authority para operations y
un agent sólo puede proponer acciones human-required.

## What to build

- Operation Registry con stable ID, Zod input/output, authority class, scopes,
  sync/durable, CAS/idempotency, event/receipt y problems.
- Tablas `delegation_grants`, `human_proposals` (migration prefix `030`).
- Grant project/conversation/role/operations/version/expiry/revocation.
- Use cases create/revoke grant, create/list/confirm/reject proposal.
- Payload canonical + digest + expected version.
- Confirm revalida human session, proposal pending, digest, grant y CAS; luego
  invoca la operation original como human.
- Frontend inbox/proposal detail/confirm/reject feature.
- Registry projection functions consumibles por HTTP/MCP; no registrar MCP.

Registrar inicialmente project reads/amend operations de S0 con la
clasificación del contract.

## Write scope

- `apps/backend/src/modules/authority/`;
- `apps/frontend/src/features/human-proposals/`;
- `packages/contracts/src/{operations,authority}/`;
- migration `030_*`;
- tests propios.

## Acceptance criteria

- `PKG-100-AC1`: mismo operation definition produce schema/policy estable.
- `PKG-100-AC2`: agent no ejecuta human-required; obtiene proposal.
- `PKG-100-AC3`: confirmation exacta ejecuta una vez y enlaza ambas autorías.
- `PKG-100-AC4`: stale/altered/expired/revoked proposal no ejecuta.
- `PKG-100-AC5`: audit nunca atribuye agent action a human.
- `PKG-100-AC6`: UI muestra payload/diff/consecuencia/version.

## Stop conditions

- Necesita human-delegate principal.
- Duplica operation policy en controller/UI.
- Confirm permite wildcard o future payloads.

## Completion receipt additions

Operation IDs iniciales, authority matrix y attack/replay cases.
