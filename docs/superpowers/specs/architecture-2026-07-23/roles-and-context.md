# Roles y contexto

← [índice](README.md) · autoridad: HJ-004/D68/D91

## Catálogo inicial

| Role | Residuo semántico | No puede |
|---|---|---|
| `human-interface` | aclarar, explicar, redactar proposals, orientar decisiones | impersonar human, implementar, operar lifecycle/Git |
| `planner` | convertir intent aprobado en plan/sprints/tasks | aceptar scope o ejecutar delivery |
| `refuter` | falsificar intent/plan/assumptions | modificar plan silenciosamente |
| `implementer` | producir un candidate scoped | cambiar scope, shared state o integrar |
| `reviewer` | juzgar candidate/requirements/tests/design/risk | editar, self-review, integrar o cerrar |

`delivery-orchestrator` no forma parte del catálogo inicial. La coreografía
determinista pertenece al backend. Sólo se agregará un role nuevo si aparece
una excepción semántica con use case, input/output, authority, handoff y
acceptance propios.

## Handoffs

```text
human
  ↕ human-interface
planner → refuter → human proposal/decision
  ↓ accepted plan
backend worker → implementer → candidate → reviewer
  ↓ approved receipt
backend Candidate Integration → task completion
```

Human-interface puede solicitar planning/refutation mediante operations
delegables. Amend/accept/reject reservados producen proposal y esperan
confirmación humana.

## Independencia

- Planner, refuter, implementer y reviewer usan attempts/sessions separados.
- Artifact registra producer role/session/context digest.
- Reviewer input es candidate exacto y self-review falla mecánicamente.
- V1 exige separación de attempt/session. Una policy futura podría además
  exigir distinto profile/model/harness; esa generalización no se implementa
  ahora.
- Ningún role recibe chain-of-thought de otro; recibe artifacts y evidencia.

## Context packs

Backend arma context determinísticamente desde fuentes autoritativas:

- project/intent/plan/task versionados;
- role card y operation capabilities;
- requirements/write-set/candidate exactos;
- policy/config digests;
- evidence/freshness.

Raw transcript es observación no autoritativa. Los packs son bounded,
versionados y registran digest. Un agent no busca “el último archivo” para
inferir autoridad.

## Role activation

Existir semánticamente no implica ser invocable. Un role necesita execution
profile sólo cuando un workflow activo lo invoca. Closure valida únicamente el
subconjunto gestionado y preserva configuración externa, fallando ante colisión
de IDs.
