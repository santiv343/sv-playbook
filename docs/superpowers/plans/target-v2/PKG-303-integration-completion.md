# PKG-303 — Candidate Integration and task completion

**Type:** AFK

**Blocked by:** PKG-302

**Coverage source:** `REQ-025=AC1..AC5,AC8`; `REQ-026=AC6,AC7`;
`REQ-036=AC9`
**Outcome:** approved candidate se integra FF-only con CAS y task completion
ocurre en step DB separado.

## What to build

- Tabla `integration_receipts` (migration prefix `110`).
- Pure `IntegrationGate`.
- Effect `candidate-integration-v1` con probe/reconcile Git.
- Step `integrateCandidate(candidateId, expectedTargetSha)`:
  `integrated | already-integrated | target-moved | rejected | ambiguous`.
- `IntegrationReceipt`: strategy, ref, before/candidate/result/observed SHA,
  verify/review refs, effect key.
- Antes del efecto, task pasa `review→integrating` sólo si el gate admite el
  candidate. Receipt `integrated|already-integrated` mueve
  `integrating→integrated`; outcomes no exitosos no simulan integración.
- Step DB `completeTask(taskId,integrationReceiptId)` produce
  `TaskCompletionReceipt` como job event/artifact y mueve
  `integrated→completed`.
- Completion mueve a `ready` cada dependent cuyos prerequisites están todos
  completed; worker podrá iniciar el siguiente sin acción humana.
- Fast-forward-only conditional ref update.
- Target moved no rebasea/mergea; bloquea con recovery.
- Crash injection antes/después Git CAS y antes/después receipt/completion.

## Write scope

- `apps/backend/src/modules/delivery/integration/`;
- `packages/contracts/src/delivery/integration/`;
- migration `110_*`;
- tests/fault fixtures propios.

## Acceptance criteria

- `PKG-303-AC1`: gate exige approved independent review + fresh verify SHA.
- `PKG-303-AC2`: ref update es FF-only y CAS expected target.
- `PKG-303-AC3`: candidate ancestro retorna already-integrated.
- `PKG-303-AC4`: target moved fuera de candidate no toca ref.
- `PKG-303-AC5`: crash Git→receipt reconcilia sin repetir efecto.
- `PKG-303-AC6`: crash integration→completion queda `integrated` y resume sólo
  completion.
- `PKG-303-AC7`: task no completa sin compatible receipt.
- `PKG-303-AC8`: no merge/squash/conflict resolution.
- `PKG-303-AC9`: completion desbloquea sólo dependents elegibles y el siguiente
  delivery arranca automáticamente.

## Stop conditions

- Integrate y complete sólo pueden implementarse como operación monolítica.
- Git result no puede probarse con refs/ancestry.
- Requiere human/agent authority para actualizar target.

## Completion receipt additions

Crash matrix completa, before/candidate/result SHAs y event sequence.
