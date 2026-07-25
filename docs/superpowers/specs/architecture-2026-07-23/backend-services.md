# Módulos del backend

← [índice](README.md) · autoridad: D80/D90/D91

El backend es un modular monolith. Los módulos se derivan de lifecycle e
invariantes, no de directorios legacy ni de un número fijo.

## Boundaries iniciales

- **Projects/Intent:** aggregate, versionado, CAS y provenance.
- **Identity/Authority:** sessions, principals, grants, proposals y policy.
- **Planning:** plan/refutation bundle, sprints y tasks.
- **Jobs/Artifacts:** durable choreography, attempts, events y receipts.
- **Agent Execution:** RunSpec/context, OpenCode y MCP capability.
- **Workspace/Delivery:** sandbox, worktree, candidate y verify.
- **Review/Integration:** verdict independiente, FF-only integration y
  completion.
- **Observability/Recovery:** read models, SSE, signals y actions tipadas.
- **Operations:** migrations, backup/restore y health.

## Dependency rule

Call flow puede ir de interface a application a ports. Imports van hacia
adentro: adapters/infrastructure dependen de application/domain contracts;
domain no importa Postgres, HTTP, MCP, Git, OpenCode, React ni worker.

## Una fuente por hecho

- Operation registry: schemas/authority/transport generation.
- Role catalog: roles/handoffs.
- Effect registry: invoke/probe/reconcile/receipt.
- Config catalog: opiniones y policies.
- Postgres constraints: invariantes persistentes.

No se duplican enums/routes/roles/effect kinds entre frontend, HTTP, MCP y
worker. `packages/contracts` contiene schemas derivados de frontera, no una
segunda lógica de dominio.
