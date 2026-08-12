# PKG-300 — Task delivery, worktree and implementer

**Type:** AFK

**Blocked by:** PKG-209

**Coverage source:** `REQ-021=AC1`; `REQ-022=AC2..AC6`;
`REQ-034=AC3..AC7`; `REQ-036=AC8,AC11`; `REQ-037=AC9`;
`REQ-039=AC10,AC11`
**Outcome:** una ready task inicia un implementer en workspace durable y
termina con cambios inspeccionables, sin candidate todavía.

## What to build

- Tabla `workspaces` (migration prefix `080`), incluyendo task, attempt,
  relative ref, base/expected target SHA, lease/status y cleanup evidence.
- `GitWorkspacePort`: provision/get status/preserve/cleanup.
- Path `.worktrees/<task-id>/<attempt-id>`; DB nunca path absoluto/cwd.
- System-only `startTaskDelivery` crea job/attempt/workspace y mueve task
  `ready→running`.
- Worker inicia automáticamente la siguiente task ready cuando no existe
  delivery activo; no hay trigger humano. Selección total:
  dependencies satisfied, `position ASC`, `createdAt ASC`, `taskId ASC`, con
  claim CAS en la misma transacción.
- Context pack implementer: exact task/intent/plan, write scope, requirements,
  allowed MCP operations.
- Role `implementer`; OpenCode child corre con cwd asignado, env allowlist,
  process group y sin human/DB/shared credentials.
- Runtime inspecciona Git diff/write-set; agent sólo devuelve structured report.
- Escape detection (`..`, sibling changes, out-of-scope writes) bloquea. No
  afirmar prevención adversarial.

`delivery.maxConcurrent` y `delivery.maxAttempts` se leen de instance config;
los valores v1 son uno y tres. No se duplican como literales del módulo.
Retry conserva position y consume su budget antes de una task de menor
prioridad; al quedar blocked libera el slot y el worker continúa.

## Write scope

- `apps/backend/src/modules/delivery/workspaces/`;
- `apps/backend/src/modules/delivery/implementer/`;
- `packages/contracts/src/delivery/{workspaces,implementer}/`;
- migration `080_*`;
- tests propios.

## Acceptance criteria

- `PKG-300-AC1`: dos starts no crean deliveries concurrentes.
- `PKG-300-AC2`: workspace/base/target son durables y retry los conserva.
- `PKG-300-AC3`: implementer recibe sólo task exacta/capabilities permitidas.
- `PKG-300-AC4`: process cleanup se verifica al cancel/timeout.
- `PKG-300-AC5`: out-of-scope/sibling modification bloquea con evidence.
- `PKG-300-AC6`: agent no cambia task lifecycle/Git target ref.
- `PKG-300-AC7`: límite no-adversarial aparece en UI/API evidence.
- `PKG-300-AC8`: una ready task inicia sin click/comando humano y respeta el
  límite de un delivery.
- `PKG-300-AC9`: concurrencia/attempt budget usados coinciden con config
  validada.
- `PKG-300-AC10`: dos o más ready tasks siempre seleccionan la misma por
  position/createdAt/taskId y dos workers no divergen.
- `PKG-300-AC11`: retry conserva prioridad hasta agotar budget; blocked libera
  el slot y no hambrea al resto del sprint.

## Stop conditions

- Workspace deriva de cwd/common root.
- Requiere Docker socket/Agent Runtime.
- Para continuar hay que prometer containment adversarial.

## Completion receipt additions

Worktree commands, environment allowlist, escape cases y explicit security
limitation.
