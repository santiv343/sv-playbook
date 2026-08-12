# PKG-103 — OpenCode agent-turn effect

**Type:** AFK

**Blocked by:** PKG-101, PKG-102

**Coverage source:** `REQ-013=AC1..AC6`
**Outcome:** un job ejecuta un turno OpenCode real, persiste identidad/receipt
y puede comprobar si ocurrió tras crash.

## What to build

- Provider-neutral `AgentExecutionPort`.
- OpenCode adapter prepare/start/observe/cancel/probe/reconcile.
- Effect kind `agent-turn-v1`.
- RunSpec mínimo: project, conversation, role, context digest, provider
  profile, allowed capability reference.
- Environment allowlist; child process group cancelable.
- Provider session/turn IDs en attempt/receipt.
- Structured agent-visible output validado; raw stream redacted/unverified.
- Fake adapter contract suite + live OpenCode acceptance fixture.

No agrega tabla. No implementa workspace/Git o sandbox adversarial.

## Write scope

- `apps/backend/src/modules/agent-execution/`;
- `packages/contracts/src/agent-execution/`;
- OpenCode fixtures/tests.

No editar jobs/conversations internals; usar ports públicos.

## Acceptance criteria

- `PKG-103-AC1`: fake y OpenCode pasan el mismo adapter contract.
- `PKG-103-AC2`: provider session/turn/context digest quedan en receipt.
- `PKG-103-AC3`: cancel mata process group y verifica cleanup.
- `PKG-103-AC4`: crash tras provider accept se probea sin duplicar turn.
- `PKG-103-AC5`: unavailable/unknown nunca se convierte en success.
- `PKG-103-AC6`: child no recibe human/DB/shared secrets por environment.

## Stop conditions

- OpenCode no ofrece evidencia suficiente para probe; registrar gap exacto.
- Requiere interpretar texto libre como completion.
- Requiere un Agent Runtime service.

## Completion receipt additions

OpenCode version/config, live run IDs, probe evidence y límites de aislamiento.
