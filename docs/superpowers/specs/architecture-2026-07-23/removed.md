# Superficie que no entra al target

← [índice](README.md) · autoridad: D61–D92/PRINCIPLE-015

## Se elimina

- User/agent operational CLI de negocio.
- `src/serve` y consola vanilla.
- daemon, auto-forward y coordinación de procesos CLI.
- SQLite store, migrations, backup y repositories.
- packet como aggregate/nombre target y espejos `docs/packets/*.md`.
- dispatch/gateway loops y state machines propias.
- promotion como nombre, aggregate, tablas y operación monolítica.
- runtime service, runtime credential y API claim/heartbeat.
- delivery-orchestrator inicial sin use case semántico.
- roles/profiles dummy y projection destructiva de config externa.
- paths/workspace derivados de cwd/common root.
- direct DB access, manual lifecycle y retry/force ciego.
- dual-write, compatibility API y segundo engine.
- tablas/projections/caches sin consumer target.

## Lo que sí sobrevive como invariante

- versionado/CAS, leases y claims durables;
- immutable artifacts/candidates/receipts;
- provider effect keys más probe/reconcile;
- context assembly y output validation;
- worktree privado y cleanup seguro;
- independent review y self-review guard;
- verify inmediato;
- Git update CAS/idempotente;
- backup/restore probado;
- SSE resumible y provenance.

Estas garantías se reimplementan en módulos target; no obligan a conservar los
directorios, tablas, loops o nombres legacy.

## Regla de retiro D92

No hay cutover capability-by-capability porque no existen usuarios o datos
productivos dependientes. Todo lo anterior se retira en `PKG-000 Target
Reset`. El reset debe ser atómico: preserva autoridades/fixtures, crea
skeleton y verify target, elimina legacy y termina verde.

Characterization sólo se permite para rescatar un algoritmo target
seleccionado; no es precondición general. No se guarda `legacy/`, importer o
snapshot en HEAD. La historia Git y el audit D1–D92 son la trazabilidad.
