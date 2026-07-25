# PKG-402 — Observable signals with provenance

**Type:** AFK

**Blocked by:** PKG-309

**Coverage source:** `REQ-027=AC1..AC6,AC8`; `REQ-038=AC7`
**Outcome:** estado visible distingue facts, agent reports y unavailable usando
source/freshness uniforme.

## What to build

- `Signal<T>` contract: value, source, observedAt, freshness,
  `available|unavailable|error`, evidence ref.
- Reducers/read models para job/agent/process/Git/files/verify/review/
  integration/provider health.
- Checks/CI vienen de VerificationReceipt o adapter SCM configurado; si no
  existe adapter externo quedan `unavailable`, no green.
- Files/write-set desde Git/runtime, no agent stream.
- Cost sólo si provider receipt lo informa; unknown no es zero.
- Raw provider stream marcado unverified y retention acotada.
- SSE events invalidan read models; no segundo telemetry stream.
- Frontend shared signal components/badges.
- Reducer de human attention por `touchId`: attention request, human-initiated
  change, override, checkpoint y repeated request. Resolution del mismo touch
  no suma otra vez.
- Reportar p50/p95 por task/sprint accepted junto a rejection/reopen/incident/
  repeated-request rates.

No tabla signals: se deriva de authoritative state/events.

## Write scope

- `apps/backend/src/modules/observability/`;
- `apps/frontend/src/shared/signals/`;
- `packages/contracts/src/signals/`;
- reducer/component tests.

## Acceptance criteria

- `PKG-402-AC1`: cada signal declara source/time/status.
- `PKG-402-AC2`: provider caída muestra unavailable, no success/failure fake.
- `PKG-402-AC3`: files/write-set ignora agent self-report.
- `PKG-402-AC4`: absent cost queda unknown.
- `PKG-402-AC5`: SSE reconnect actualiza sin duplicate state.
- `PKG-402-AC6`: no raw secret/transcript durable en events.
- `PKG-402-AC7`: presentation+resolution de una proposal cuentan un touch y
  el reporte incluye quality guards.
- `PKG-402-AC8`: sin SCM adapter, CI/checks figura unavailable y local verify
  conserva su propia provenance.

## Stop conditions

- Requiere tabla/stream/worker de telemetry.
- Reducer duplica domain state como autoridad.
- UI necesita inferir freshness localmente.

## Completion receipt additions

Signal source matrix, retention/redaction y unavailable screenshots/tests.
