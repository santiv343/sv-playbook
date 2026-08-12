# Arquitectura objetivo — índice normativo

**Estado:** `READY FOR IMPLEMENTATION`

**Autoridad:** D90 corregida por D91–D94

**Contrato:** [implementation-contract.md](implementation-contract.md)
**Plan y packages:** [target-v2/README.md](../../plans/target-v2/README.md)

## Decisión en una pantalla

- Mismo repo; Target Reset atómico antes de S0 y sin convivencia legacy.
- Backend TypeScript modular monolith, Postgres sole-writer y worker in-process.
- Frontend React/Vite como única superficie operacional humana.
- MCP run-scoped como adapter de application capabilities para agentes.
- OpenCode detrás de `AgentExecutionPort`.
- Cinco roles iniciales: human-interface, planner, refuter, implementer,
  reviewer.
- Human-interface es agente con delegación limitada; nunca impersona al humano.
- Lenguaje target: `task`, Agent Execution y Candidate Integration.
- Candidate Integration v1 es fast-forward-only y separa integración de
  completion.
- Completion mecánico termina la task; el human acepta o pide cambios sobre el
  outcome final del sprint.
- Delivery usa `position` como orden total; blocked work puede replanificarse
  o abandonarse sin impedir el outcome.
- CLI, `serve`, daemon, SQLite, `packet` y `promotion` no existen en el target.
- Legacy se elimina en el Target Reset porque no tiene usuarios ni continuidad
  operativa; el mismo cambio deja skeleton/build/verify target verdes.
- Learning queda fuera del plan actual.

## Recorrido de producto

`project/intent → human-interface → plan → refutation → human decision →
sprint/tasks → implementer → candidate → reviewer → verify →
Candidate Integration → task completion → human sprint outcome`

El backend realiza toda coreografía determinista. El founder expresa intención,
revisa propuestas y toma decisiones irreducibles; no lanza agentes, administra
leases, opera Git ni usa CLI.

## Documentos

| Documento | Contenido |
|---|---|
| [implementation-contract.md](implementation-contract.md) | Contrato exacto compartido por todos los implementation packages |
| [product-intent-and-acceptance.md](product-intent-and-acceptance.md) | Objetivo de producto, journeys y gates |
| [roles-and-context.md](roles-and-context.md) | Cinco roles y handoffs |
| [mcp-and-identity.md](mcp-and-identity.md) | Principals, delegación y MCP |
| [backend-api.md](backend-api.md) | Application registry, HTTP/SSE y API |
| [runtime-engines.md](runtime-engines.md) | Jobs, effects, agents y Candidate Integration |
| [operational-decisions.md](operational-decisions.md) | Deployment, workspaces, frontend y naming |
| [data-and-migrations.md](data-and-migrations.md) | Postgres, Target Reset, backup y retención |
| [backend-services.md](backend-services.md) | Módulos y límites |
| [principles-and-taste.md](principles-and-taste.md) | Principios aplicados |
| [removed.md](removed.md) | Legacy que no entra al target |
| [remaining-work.md](remaining-work.md) | Orden ejecutable |
| [HANDOFF.md](HANDOFF.md) | Continuidad en frío |

## Evidencia, no norma

- [Registro de auditoría D1–D94](../2026-07-23-arquitectura-simplificacion.md)
- [Mapa del sistema actual](../2026-07-23-mapa-flujo-app.md)
- [Concepto operativo completo en pseudocódigo](../2026-07-26-concepto-operativo-playbook.md)

El registro conserva hipótesis y decisiones superseded para trazabilidad. Este
directorio es el spec limpio vigente.
