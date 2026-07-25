# PKG-400 — Agent effect recovery

**Type:** AFK

**Blocked by:** PKG-309

**Coverage source:** `REQ-011=AC1..AC4`; `REQ-028=AC1..AC6`
**Outcome:** timeout/crash/provider-unavailable en agent turns tienen probe,
reconcile y acciones seguras sin retry ciego.

## What to build

- Completar `agent-turn-v1` recovery matrix:
  not-started/completed/ambiguous/unavailable.
- System operations `cancelAttempt`, `retrySafeAgentStep`,
  `reconcileAgentEffect`, `preserveWorkspace`, `abandonAttempt`.
- Retry sólo con probe not-started o provider idempotency comprobada.
- Ambiguous queda blocked con evidence y operation IDs aplicables.
- Process liveness es señal, no proof de provider completion.
- Fault tests en cada frontera prepare/invoke/provider-accept/receipt.

No UI global; exportar recovery descriptors para PKG-404.

## Write scope

- `apps/backend/src/modules/recovery/agent/`;
- `packages/contracts/src/recovery/agent/`;
- agent fault fixtures/tests.

## Acceptance criteria

- `PKG-400-AC1`: crash antes de invoke permite retry.
- `PKG-400-AC2`: crash después de accept probea receipt/session sin duplicar.
- `PKG-400-AC3`: ambiguous no ofrece retry.
- `PKG-400-AC4`: cancel verifica process/provider terminalidad.
- `PKG-400-AC5`: preserve/abandon no borra cambios silenciosamente.
- `PKG-400-AC6`: unavailable conserva source/time/error y no se vuelve failed
  semántico automáticamente.

## Stop conditions

- Provider no permite distinguir estados y se propone fingir idempotency.
- Recovery requiere terminal/DB manual.
- Se agrega un segundo monitor loop.

## Completion receipt additions

Fault matrix, allowed action por state y provider evidence.
