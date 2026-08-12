# PKG-109 — S1 human-interface integration

**Type:** AFK gate

**Blocked by:** PKG-100, PKG-101, PKG-102, PKG-103, PKG-104

**Coverage source:** `REQ-007=AC2,AC6`; `REQ-008=AC2..AC4,AC6`;
`REQ-009=AC3,AC4`; `REQ-012=AC1,AC5`; `REQ-013=AC1,AC5`;
`REQ-014=AC2..AC4,AC6`; `REQ-015=AC1..AC7`
**Outcome:** founder conversa con human-interface real; el agent consulta y
propone, pero no puede impersonar al human.

## What to build

- Registrar authority/jobs/conversation/MCP plugins y exports.
- Role config target `human-interface` con prompt/contract mínimo.
- Context compiler project+active intent+authority+conversation.
- `sendHumanInterfaceTurn`: append human message, create agent-turn job, mint
  capability, persist agent reply/receipts.
- Conectar frontend thread, job progress y proposal inbox.
- Live OpenCode E2E: una read delegable y un intent amendment human-required.
- Restart/reconnect durante agent turn.
- Actualizar schema budget acumulado: 12 application tables.

No agregar role, table o policy.

## Write scope

- composition roots/route exports de S1;
- human-interface role/config/context assembly;
- S1 E2E/fixtures;
- schema budget.

## Acceptance criteria

- `PKG-109-AC1`: conversación live multi-turno usa active intent correcta.
- `PKG-109-AC2`: read delegable se audita agent+grant, no human.
- `PKG-109-AC3`: amendment queda proposal hasta click human exacto.
- `PKG-109-AC4`: stale proposal no cambia intent.
- `PKG-109-AC5`: restart recupera conversation/job sin repetir explicación.
- `PKG-109-AC6`: capability revocada corta acceso.
- `PKG-109-AC7`: no Git/workspace aparece en S1.

## Stop conditions

- Human-interface necesita human cookie/token.
- Agent turn sólo puede completarse por parsing de prosa.
- Live OpenCode no puede reconciliar restart.

## Completion receipt additions

E2E trace, agent/provider IDs, authority audit y schema/module counts.
