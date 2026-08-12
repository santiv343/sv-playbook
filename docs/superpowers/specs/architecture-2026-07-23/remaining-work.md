# Próximo paso — ejecutar el target por slices

← [índice](README.md) · autoridad: D91–D94

El plan ejecutable y el grafo de packages están en
[target-v2/README.md](../../plans/target-v2/README.md). No queda investigación
abierta que bloquee el Target Reset.

## Orden

- **Pre-slice — Target Reset:** skeleton target + build/verify + retiro total
  del legacy en un único change set verde.
- **S0 — Producto durable sin agentes:** Compose/Postgres, backend, frontend,
  project/intent, sesión humana, CAS y SSE.
- **S1 — Primer agente real:** human-interface, AgentExecutionPort, MCP,
  DelegationGrant y proposal/confirm.
- **S2 — Planning:** jobs/artifacts, planner/refuter, bundle acumulativo,
  sprints/tasks.
- **S3 — Delivery:** sandbox/worktree, implementer, candidate, reviewer,
  verify y Candidate Integration FF-only.
- **S4 — Recovery/operación:** recovery UI, effect reconcile, human scope/final
  outcome y backup/restore.

Learning no forma parte de este plan.

## Primer incremento de producto

S0 termina sólo cuando el founder puede desde frontend:

- crear o reanudar un project;
- crear y enmendar intent con versión/digest visible;
- perder/reiniciar todos los procesos y recuperar el mismo estado;
- recibir events SSE sin huecos al reconectar.

No se crea un chat ficticio ni un log de agente en este slice.

## Decisiones que no deben reabrirse durante implementación

- Postgres target desde el inicio.
- No user CLI, `serve`, daemon o SQLite target.
- MCP no accede DB ni decide lifecycle.
- Human-interface no impersona al humano.
- Task es el término canónico.
- Candidate Integration FF-only; completion separado.
- Cinco roles; sin delivery-orchestrator inicial.
- Sin convivencia o migración de historia legacy.
- La generalización y selection policy del refuter quedan diferidas; el
  refuter único del tracer sí forma parte de S2.

## Riesgos que cada slice debe probar

- S0: durabilidad, CAS y reconnect.
- S1: confused deputy, capability drift y sesión multi-turno.
- S2: lineage intent/plan y independencia planner/refuter.
- S3: aislamiento, effect ambiguity, exactitud de SHA y gate compuesto de
  complejidad (≤25 tablas objetivo, ≤10 módulos, un engine/worker/event
  stream).
- S4: recoverability, restore real y ausencia final de legacy.

## No hacer

- Arreglar `src/cli` para usarlo como producto.
- Portar `serve` a medias.
- Construir una compatibility API SQLite.
- Copiar las 83 tablas o tratar el manifest esperado de 20 tablas como una
  cuota que justifique esconder invariantes.
- Dar al agente token humano o credential de worker.
- Unir integrate+complete en una transacción ficticia.
- Reintroducir legacy, snapshot SQLite o equivalence general.
- Implementar learning o un policy engine de refuter.
