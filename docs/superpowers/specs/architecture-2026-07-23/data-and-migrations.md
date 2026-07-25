# Datos, migraciones, reset y backup

← [índice](README.md) · autoridad: D62/D72–D82/D87/D90–D92

## Postgres desde Slice 0

Postgres es la única Operational Store target. No se crea repository adapter
target para SQLite ni dual-write.

El schema se deriva de use cases:

- lifecycle;
- invariantes/constraints;
- queries/read models;
- retention;
- acceptance tests.

No existe baseline obligatorio de tablas. JSONB se usa para payloads
versionados sin esconder relaciones o invariantes que requieren constraints.

## Invariantes iniciales

- Una intent version vigente por project, activada por CAS.
- Artifacts/receipts inmutables y digestados.
- Un claim activo compatible por step/attempt.
- Cada task referencia intent y plan exactos.
- Candidate referencia task/producer/SHA exactos.
- Task completion requiere IntegrationReceipt compatible.
- Events tienen sequence estable y actor/provenance.

## Migraciones

- Forward migrations versionadas y verificadas antes de readiness.
- Migrator separado del request path.
- Constraints primero; backfill y activation explícitos para cambios online.
- Downgrade no se finge: rollback restaura artifact/backup compatible.
- Tests usan Postgres real para locks, CAS y transactions.

## Legacy y Target Reset

No existe migración de historia operacional. El founder confirmó que no hay
usuarios ni continuidad productiva. No se crean importer, mapping, snapshot
SQLite, dual-write, equivalence suite o ventana de rollback.

Antes de S0, el Target Reset preserva únicamente autoridades committed y
fixtures con consumer target explícito. Git conserva el código/historia
eliminados. El mismo change set crea skeleton/build/verify target y termina
verde.

## Retención y backup

El runtime conserva autoridad, artifacts/receipts referenciados, decisiones,
incidentes y evidencia necesaria. Derived telemetry se compacta según policy.
Failed attempts target sólo sobreviven si un incident/proposal/decision/golden
fixture los referencia.

Backup y restore siguen [operational-decisions.md](operational-decisions.md).
