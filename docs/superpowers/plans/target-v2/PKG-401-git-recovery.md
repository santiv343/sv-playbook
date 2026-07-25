# PKG-401 — Git integration recovery

**Type:** AFK

**Blocked by:** PKG-309

**Coverage source:** `REQ-028=AC1..AC6`
**Outcome:** ambiguous/already-integrated/target-moved tienen reconcile y
continuación explícita sin merge automático.

## What to build

- System operations `reconcileIntegration`, `resumeTaskCompletion`,
  `replanTargetMoved`.
- Probe por target ref, candidate ancestry y expected/before/result SHAs.
- Ambiguous se resuelve a integrated/already/target-moved o permanece blocked
  con evidence.
- `resumeTaskCompletion` sólo usa compatible immutable receipt.
- `replanTargetMoved` preserva candidate/review viejos y crea nuevo
  delivery/candidate base; exige verify+review nuevos.
- Workspace cleanup sólo tras terminalidad no ambigua.
- Fault tests concurrent target movement y crash.

No rebase/merge/squash automático.

## Write scope

- `apps/backend/src/modules/recovery/git/`;
- `packages/contracts/src/recovery/git/`;
- Git fault fixtures/tests.

## Acceptance criteria

- `PKG-401-AC1`: target=candidate reconcilia integrated.
- `PKG-401-AC2`: candidate ancestor reconcilia already-integrated.
- `PKG-401-AC3`: unrelated target queda target-moved sin tocar ref.
- `PKG-401-AC4`: completion resume no reinvoca Git.
- `PKG-401-AC5`: target-moved path produce identity nueva y re-review.
- `PKG-401-AC6`: cleanup no destruye unresolved workspace.

## Stop conditions

- Se necesita force/reset target.
- Se pretende reutilizar review de otro SHA.
- Resultado no puede probarse con Git evidence.

## Completion receipt additions

Git graph fixtures, before/candidate/observed SHAs y recovery outcomes.
