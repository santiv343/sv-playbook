# PKG-301 — Immutable candidate and clean verify

**Type:** AFK

**Blocked by:** PKG-300

**Coverage source:** `REQ-023=AC1..AC7`; `REQ-028=AC9`;
`REQ-036=AC8`; `REQ-040=AC9`
**Outcome:** backend convierte el workspace implementado en candidate
inmutable y verifica el SHA exacto.

## What to build

- Tabla `candidates` (migration prefix `090`).
- Backend inspecciona requirements/write-set/diff, stagea y crea commit con
  identidad system; implementer no actualiza target ref.
- Candidate guarda task/version, intent/plan, base/expected target, SHA, diff
  digest, workspace, producer attempt/session y timestamps.
- `VerificationPort` ejecuta verify configurado contra candidate SHA.
- Verify receipt incluye command/config digest, SHA, exit, timestamps y safe
  output reference.
- Crear el candidate y mover task `running→review` ocurre atómicamente.
- Fallo de verify conserva receipt y vuelve a `ready` para un nuevo attempt si
  queda budget; al agotarlo deja task `blocked` con reason
  `attempts-exhausted` y recovery tipada.
- Candidate detail/read API descriptor.

## Write scope

- `apps/backend/src/modules/delivery/candidates/`;
- `apps/backend/src/modules/delivery/verification/`;
- `packages/contracts/src/delivery/{candidates,verification}/`;
- migration `090_*`;
- tests propios.

## Acceptance criteria

- `PKG-301-AC1`: candidate SHA/diff reproducen workspace autorizado.
- `PKG-301-AC2`: out-of-scope/dirty/untracked prohibido bloquea candidate.
- `PKG-301-AC3`: verify corre con HEAD=candidate SHA.
- `PKG-301-AC4`: agent-reported green no cuenta.
- `PKG-301-AC5`: candidate row/artifact no puede mutarse.
- `PKG-301-AC6`: retry devuelve candidate/receipt previo o crea nueva identity
  explícita; nunca sobrescribe.
- `PKG-301-AC7`: task sólo entra en `review` junto con un candidate durable.
- `PKG-301-AC8`: verify failed nunca avanza a review y produce retry acotado o
  blocked sin perder evidencia.
- `PKG-301-AC9`: attempts-exhausted emite reason/evidence estable consumible por
  blocked-task recovery.

## Stop conditions

- Candidate commit lo controla agent.
- Verify corre contra working tree/SHA diferente.
- Requiere tabla separada de verify receipts.

## Completion receipt additions

Candidate/verify schemas, exact SHAs, dirty/write-set negative cases.
