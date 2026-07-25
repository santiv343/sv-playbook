# PKG-201 — Planner agent execution

**Type:** AFK

**Blocked by:** PKG-200

**Coverage source:** `REQ-017=AC1..AC6`
**Outcome:** planner transforma una intent exacta en plan/sprint/task
proposals validadas y produce stage `planned`.

## What to build

- Role config `planner`.
- Context pack: project, exact intent, planning schema, principles aplicables.
- `requestPlanning` delegable operation crea planning job.
- Agent step usa AgentExecution/MCP y produce structured planning output.
- Runtime valida schema, acceptance fields, dependencies y scope antes de
  crear artifact.
- UI planning progress/result feature autocontenida.
- Fake deterministic adapter tests + live OpenCode fixture.

No materializa tasks ni acepta el plan.

## Write scope

- `apps/backend/src/modules/planning/planner/`;
- `apps/frontend/src/features/planning/planner/`;
- `packages/contracts/src/planning/planner/`;
- planner role/context fixtures y tests.

## Acceptance criteria

- `PKG-201-AC1`: output inválido no crea planned artifact.
- `PKG-201-AC2`: artifact referencia exact intent version/digest.
- `PKG-201-AC3`: retry/restart no duplica plan artifact.
- `PKG-201-AC4`: planner no recibe human-required capability.
- `PKG-201-AC5`: live output contiene task proposals con observable acceptance.
- `PKG-201-AC6`: agent prose no sustituye structured output.

## Stop conditions

- Planner necesita escribir tasks/DB directamente.
- Acceptance sólo puede expresarse como texto sin schema.
- Se agrega routing/risk policy.

## Completion receipt additions

Role/context digest, live job/artifact IDs y schema rejection evidence.
