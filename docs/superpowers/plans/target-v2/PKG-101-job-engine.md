# PKG-101 — Single durable job and effect engine

**Type:** AFK

**Blocked by:** PKG-029

**Coverage source:** `REQ-010=AC1..AC3,AC6,AC7`; `REQ-011=AC4,AC5`
**Outcome:** un worker Postgres ejecuta/reanuda jobs y bloquea efectos
ambiguos sin segunda cola.

## What to build

- Tablas `jobs`, `job_steps`, `job_attempts`, `job_events`
  (migration prefix `040`).
- Estados/transiciones exactos del contract.
- Claim por transaction + lease/expected status.
- Heartbeat y expiry.
- Un worker loop con polling; optional LISTEN/NOTIFY wake-up.
- `EffectRegistry` con prepare/invoke/probe/reconcile/receipt/retry/timeout.
- Actor `system` sólo en audit.
- Job demo determinista `system.noop-v1` para probar lifecycle/restart.
- Read API/plugin para job/steps/events y frontend job status feature mínima.

No agregar tabla idempotency, queue, outbox adicional o per-effect state.

## Write scope

- `apps/backend/src/modules/jobs/`;
- `apps/backend/src/platform/worker/`;
- `apps/frontend/src/features/jobs/`;
- `packages/contracts/src/jobs/`;
- migration `040_*`;
- tests/fault fixtures propios.

## Acceptance criteria

- `PKG-101-AC1`: dos workers no reclaman el mismo step.
- `PKG-101-AC2`: restart reanuda pending/running expired correctamente.
- `PKG-101-AC3`: DB mutation + job event son atómicos.
- `PKG-101-AC4`: effect ambiguous queda blocked sin retry.
- `PKG-101-AC5`: completed effect no se invoca otra vez.
- `PKG-101-AC6`: cancel/timeout terminan en estados canónicos.
- `PKG-101-AC7`: sólo existe un worker loop/engine.

## Stop conditions

- Requiere Redis/broker.
- Effect key se usa sin probe/reconcile.
- Un adapter decide parent lifecycle.

## Completion receipt additions

SQL de claim, lease timings configurables, transition table y crash matrix.
