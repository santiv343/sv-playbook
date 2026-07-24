# Handoff — pivote de arquitectura sv-playbook

**Para quien retome esto** (vos mismo en otra sesión, u otro agente):
leé este documento primero, completo, antes de tocar nada. Es la foto
de dónde está parado el trabajo, no una decisión más — para las
decisiones, andá a [README.md](README.md).

## Qué es esto, en una frase

Se decidió (no implementó) reemplazar la CLI de sv-playbook por una app
típica — **backend persistente + frontend + MCP server**, un único
proceso dueño de la DB — porque el modelo viejo (muchos procesos CLI +
daemon de coordinación) generó bugs de concurrencia reales al
paralelizar dispatch de agentes. Todo el trabajo de esta sesión fue
**decisión y documentación**, cero código nuevo.

## Estado exacto ahora mismo

- **Rama**: `docs/arch-simplification-audit-2026-07-23`
- **PR**: [#209](https://github.com/santiv343/sv-playbook/pull/209),
  **abierto, sin mergear**, 19 commits acumulados. Nadie pidió mergearlo
  todavía — es una decisión de proceso pendiente, no técnica. Si
  retomás esto, preguntale al founder si lo mergea antes de seguir
  agregando commits arriba, o si sigue creciendo.
- **`src/` no cambió ni una línea** en toda la sesión. Maduración
  `DECLARED` únicamente (`content/taste/human.md` HJ-009): documentado
  y decidido, nada implementado, nada verificado en runtime.
- **Working tree limpio**, todo commiteado y pusheado.
- El tag git `arch-v1-cli-frozen` marca el último commit de `main`
  antes de este corte (`631b059`) — es la referencia de "cómo era el
  sistema antes del pivote".

## Por dónde empezar a leer

Dos capas, no una:

1. **[README.md](README.md)** (y los 9 documentos que linkea desde ahí)
   — el **spec limpio**, condensado, organizado por componente, sin
   narración de proceso. 952 líneas. **Es el punto de partida real** si
   vas a escribir el plan de implementación o necesitás entender qué se
   decidió.
2. **[2026-07-23-arquitectura-simplificacion.md](../2026-07-23-arquitectura-simplificacion.md)**
   (registro D1-D60, ~2100 líneas) y
   **[2026-07-23-mapa-flujo-app.md](../2026-07-23-mapa-flujo-app.md)**
   (17 tramos, trazado línea a línea del sistema actual) — el
   **registro de auditoría**. Ahí está el *por qué* de cada decisión,
   con evidencia de código citada `archivo:línea`, y las correcciones
   sobre la marcha. Cada nota del spec limpio linkea de vuelta a su
   `Dn`/`En` acá si necesitás la evidencia completa.

**No leas sólo el registro de auditoría para implementar** — tiene
ruido real de proceso (autocorrecciones, "esto lo pensé mal antes",
clasificación IDEA por IDEA) que el spec limpio ya filtró.

## Qué se decidió, resumen de una pantalla

- **Arquitectura**: CLI muere, backend+frontend(React/Vite)+MCP viven —
  [README.md](README.md).
- **Roles**: 4 activos (`human-interface`, `delivery-orchestrator`,
  `implementer`, `reviewer`), 5 dormidos con absorción explícita —
  [roles-and-context.md](roles-and-context.md).
- **Rutas**: tabla REST completa, `/packets/...` no `/tasks/...` —
  [backend-api.md](backend-api.md).
- **Motor** (gateway/promotion/orchestration/review/context): sin
  cambios de fondo, es resiliencia real — [runtime-engines.md](runtime-engines.md).
- **DB**: única fuente de verdad para packets, sin espejo `.md`; 74
  tablas reales, auditadas una por una, aceptadas como mínimo —
  [data-and-migrations.md](data-and-migrations.md).
- **Qué muere/se retira formalmente**: `cli/` casi entero, el 80% de
  `contracts/` (protocolo de propuestas, nunca usado), `enforcement/conformance.ts`,
  la autoría de packets en `.md` — [removed.md](removed.md).
- **Principios a reescribir**: PRINCIPLE-012 y PRINCIPLE-013 necesitan
  texto nuevo en `content/` cuando se implemente —
  [principles-and-taste.md](principles-and-taste.md).
- **Decisiones del founder**: sólo localhost, backup a bucket
  S3-compatible cifrado, 1 worktree por task gestionado por el backend,
  sin import en lote — [operational-decisions.md](operational-decisions.md).

## Qué falta — el próximo paso real

**No es más investigación.** El spec está cerrado: cero preguntas de
arquitectura sin decidir (verificado dos veces, la segunda a pedido
explícito del founder — ver D60). El próximo paso es **escribir el plan
de implementación** con la skill `superpowers:writing-plans`, tomando
[README.md](README.md) y sus 9 documentos como el spec de entrada.

Antes de arrancar el plan, dos cosas a tener presentes:

1. **[remaining-work.md](remaining-work.md)** lista lo que NO bloquea
   el plan pero tampoco está resuelto: 3 piezas de implementación con
   alcance propio (reescribir `content/dispatch/worker.md` para MCP,
   2 packets de remoción formal, el fix de `adopt/`), deuda que
   sobrevive el port sin agravarse (patrón de drift-detection repetido,
   3 huérfanas de seguridad, ~60 ideas de backlog ortogonales), y la
   **única pregunta genuinamente abierta**: cómo el frontend distingue
   visualmente verdad mecánica de resumen de agente (HJ-015) — es
   diseño de UI real, no algo que resuelve más lectura de código. Queda
   para cuando se brainstormee el frontend en concreto.
2. Dado el tamaño (backend completo + frontend + MCP + 5 packets de
   remoción/rescate), este NO es un solo plan — considerá si
   corresponde partirlo en sub-proyectos con su propio spec→plan→
   implementación cada uno (el propio `writing-plans` lo sugiere si el
   spec cubre subsistemas independientes). Candidatos naturales de
   corte: (a) backend core + rutas, (b) frontend, (c) MCP, (d) los 5
   packets de rescate/remoción de [backend-services.md](backend-services.md)/[removed.md](removed.md).

## Un mapa visual, si hace falta retomar la intuición rápido

[Diagrama ER completo de las 74 tablas](https://claude.ai/code/artifact/36dd1baa-8f12-4610-8fc1-abded3f1327f),
agrupado por dominio con los 4 patrones que explican el conteo (estado
mutable+historial, definición versionada+activación, receipt por paso,
uniones N:M). Útil para orientarse rápido antes de tocar el schema real
en el plan de implementación.

## Disciplina a mantener si seguís agregando a esto

- **Nada de código todavía** — si el founder no dijo explícitamente
  "arrancá a implementar", seguí en modo decisión/documentación.
- **Numeración continua**: la próxima decisión nueva es `D61` en el
  registro de auditoría, no reinicies desde D1 ni reuses un número.
- **Todo D-nuevo que cambie algo del spec limpio se propaga** a los
  documentos condensados correspondientes en la misma pasada — no dejar
  el registro de auditoría como la única fuente actualizada (es
  exactamente el tipo de drift que PRINCIPLE-004 existe para prevenir,
  y ya pasó una vez esta sesión con la sección "Puntos abiertos" que se
  desactualizó de D56 a D60 sin que nadie la tocara hasta que el
  founder preguntó).
- **Verificar contra código real, no contra memoria ni contra este
  handoff** — este documento describe el estado a `dafb4d7`
  (2026-07-24). Si pasó tiempo, confirmá contra `git log` y el código
  antes de asumir que algo sigue así.
- Si el founder cuestiona un número o una afirmación de "está bien" una
  segunda vez, no repitas la misma conclusión con más confianza —
  volvé a investigar desde la fuente real. Pasó dos veces esta sesión
  (conteo de tablas, "¿seguro que ninguna pregunta abierta?") y las dos
  veces la relectura real encontró algo que la respuesta anterior se
  había perdido.
