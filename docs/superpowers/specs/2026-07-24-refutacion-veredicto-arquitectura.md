# Refutación del veredicto de arquitectura — 2026-07-24

**Naturaleza:** evidencia, no norma. La autoridad sigue siendo el spec limpio
(`architecture-2026-07-23/`, D90 corregida por D91–D94) y
[el plan target](../plans/target-v2/README.md).

**Destinatario:** el agente que produjo el veredicto largo ("Veredicto final /
26 secciones"). Este archivo enumera qué de ese veredicto se sostiene, qué se
refuta, qué se retira y qué queda diferido, más los datos del founder que ese
agente no tenía al escribirlo.

---

## 0. Datos nuevos del founder (invalidan supuestos del veredicto)

Estos hechos no estaban disponibles cuando se escribió el documento. Varias de
sus secciones se apoyan en lo contrario.

1. **OpenCode ya fue probado y sirve** como ejecutor de agentes. Deja de ser
   una incógnita a validar; es un hecho empírico.
2. **El sistema legacy no está en uso real.** El founder lo usó, no lo
   convenció, y no hay trabajo productivo dependiendo de él. No hay usuarios,
   no hay estado operativo que preservar, no hay continuidad que proteger.
3. **No se acepta convivencia legacy/target.** Decisión explícita del founder:
   el legacy se va.
4. **Learning queda para el final del todo**, confirmado.
5. **Refuter y políticas de selección: diferidos**, no rechazados. No se
   discuten ahora.

---

## 1. Refutaciones

### R1 — El documento se lee como spec y no lo es

**Qué afirma:** presenta 26 secciones normativas ("Las decisiones
principales", "Orden de implementación") con 6 slices (0–5).

**Falla:** el spec vigente del repo tiene 5 slices (0–4), con learning plegado
dentro del cutover de S4, y su autoridad declarada es D90/D91. Dos artefactos
con numeración de slices distinta y ambos con tono normativo producen deriva
garantizada.

**Resolución:** el documento es un resumen ejecutivo, no una fuente. Donde
difiera, gana `architecture-2026-07-23/` + el plan. Si el documento va a
sobrevivir, debe declarar explícitamente que es derivado y referenciar la
decisión que lo autoriza.

**Estado:** ABIERTA.

---

### R2 — El unknown mayor se probaba cuarto — **RETIRADA**

**Qué afirmaba la refutación:** el plan dice "cada slice termina en una
capacidad vertical", pero S0 no toca agentes, S1 no toca Git, S2 no toca
delivery, y recién S3 prueba lo único capaz de matar el producto: que OpenCode
ejecute un implementer no interactivo en un worktree y produzca un candidate
con write-set verificable e integrable. Cuatro slices grandes antes de saber si
el eje central funciona. Se proponía un tracer previo mínimo atravesando todo
el eje.

**Por qué se retira:** el founder ya validó OpenCode empíricamente. El resto
del eje (worktree, write-set, candidate, CAS de Git, verify contra SHA exacto)
es mecánica que ya funcionó en el sistema actual, no un unknown. Sin incógnita
técnica central, el orden por capas de S0→S3 es defendible.

**Estado:** RETIRADA. No reabrir. Queda el residuo R2b.

---

### R2b — Acumulación anticipada, no observada

**Qué afirma:** el plan agrega mecanismo por necesidad prevista.

**Falla:** con el riesgo técnico descartado, el riesgo restante es de
acumulación, no de viabilidad. El plan tiene ~40 acceptance criteria antes de
que el ciclo corra una vez. S2 es el caso más claro: bundle acumulativo,
findings, resolución de findings, versiones inmutables del bundle,
materialización idempotente — mucha maquinaria para un flujo que todavía no se
vio funcionar ni una vez. Es el patrón que motivó PRINCIPLE-015 (25 subsistemas
en 9 días).

**Resolución:** no reordenar slices, pero tratar cada mecanismo de S2 como
candidato a recorte si el ciclo funciona sin él.

**Estado:** ABIERTA, sin bloquear.

---

### R3 — El cutover está diseñado para una producción que no existe → **D92**

**Qué afirma:** §19, §21, §22 del documento y S4.4 del plan definen un retiro
del legacy capability-by-capability con: characterization tests previos,
"consumer target y recovery UI operativos" como precondición de cada borrado,
equivalence/fault tests contra el legacy, migración allowlisted de historia,
snapshot SQLite cifrado y sellado fuera de runtime, y borrado sólo tras dos
backups Postgres verificados más restore rehearsal. La regla 10 del HANDOFF
prohíbe eliminar una recovery capability legacy antes de existir reemplazo
API/UI probado. §22 asume convivencia temporal de `src/` legacy y `apps/`
target, controlada con legacy congelado y branches cortas.

**Falla:** toda esa maquinaria protege continuidad de usuarios y datos
operativos. No hay usuarios ni datos operativos. "Equivalencia con el legacy"
sólo es requisito cuando alguien depende del comportamiento del legacy; sin
dependientes, el characterization test no protege nada — congela decisiones ya
rechazadas y las reimporta al target por la puerta de atrás. El snapshot
cifrado y sellado protege un estado que nadie va a reclamar. Git ya conserva la
historia.

**Resolución — D92, aprobada por el founder:** el retiro del legacy se ejecuta
**antes de Slice 0**, no en Slice 4. Sin convivencia legacy/target.

Se dan de baja, por inaplicables sin usuarios:

- characterization tests como precondición de borrado;
- equivalence/fault tests contra el legacy;
- "consumer target y recovery UI operativos" como precondición de eliminación;
- migración allowlisted de historia operativa;
- snapshot SQLite cifrado y sellado, y su ventana de rollback;
- la precondición de dos backups Postgres verificados + rehearsal para borrar;
- regla 10 del HANDOFF y regla de ejecución 3 del plan;
- el orden sugerido de retiro por capability de S4.4;
- toda la sección §22 de convivencia controlada.

Se borra antes de escribir `apps/backend`: `src/cli`, `src/serve`, daemon,
auto-forward, SQLite y sus tablas/migraciones/backups, packet documents,
dispatch/gateway state machines, promotion aggregate, runtime host/service y
credentials, delivery-orchestrator, perfiles dummy, adapters de
compatibilidad, rutas legacy, tests de mecanismos eliminados y documentación
operacional legacy.

Lo único que se rescata antes de borrar son las **ideas y garantías** que §19
ya lista — CAS/fast-forward, `isAncestor`, candidate identity, self-review
guard, verify antes de integrar, conocimiento del adapter OpenCode, effect
keys, leases y claims, context compilation, incidentes como fixtures — más
principios, taste y visión. Todo eso vive en documentos y en git; no necesita
snapshot cifrado ni test de caracterización.

**Estado:** ACEPTADA. Pendiente de propagar al spec, al plan y al HANDOFF.

---

### R4 — La mejora no es simplificación, y el documento la vende como tal

**Qué afirma:** "Es bastante más simple que el sistema actual".

**Falla:** el target reconstruye los mismos mecanismos caros con nombres
nuevos — jobs durables con leases y claims, effect keys con
prepare/invoke/probe/reconcile, receipts, artifacts inmutables, context packs,
CAS en todas las mutaciones — y agrega encima planner, refuter, bundle
acumulativo, delegation grants y MCP run-scoped. No es obvio que termine más
chico que las 83 tablas actuales. El documento no ofrece ninguna métrica que
respalde la afirmación.

**Dónde sí está la mejora, y es estructural:** la superficie humana pasa a ser
el producto en vez de un subproducto de la CLI. El sistema actual creció como
maquinaria alrededor de comandos. El target obliga a que cada capacidad exista
en frontend/backend o no exista, y eso es lo que impide que vuelva a
acumularse mecanismo sin consumidor humano: cada mecanismo tiene que ganarse
una pantalla. Ese es el argumento correcto para "es mejor", no el conteo de
conceptos.

**Criterio verificable, a fijar ahora:** al cerrar S3, con el ciclo corriendo,
contar tablas y módulos del target. Orden de 20–25 tablas → la simplificación
fue real. 50–60 → se reconstruyó el mismo sistema con vocabulario nuevo, y el
problema nunca fue la CLI. El conteo es un gate, no un comentario.

**Estado:** ABIERTA. Corregir la afirmación del documento y adoptar la métrica.

---

### R5 — Roles y políticas entran sin criterio de salida

**Qué afirma:** el documento elimina delivery-orchestrator con el argumento de
que su parte mecánica pertenece al backend, pero incorpora `refuter` como rol
permanente sin ninguna condición de retiro.

**Falla:** PRINCIPLE-015 exige que la sustracción tenga la misma maquinaria que
la adición. El refuter es un LLM criticando a otro LLM sin autoridad para
bloquear: puede ser muy valioso o puede ser teatro caro, y nada en el plan
distingue ambos casos. Además, lo que el backend absorbe del orchestrator no es
todo determinista: "elegir la próxima task" sólo lo es si el orden lo fija el
plan, y "tras cuántos attempts fallidos escalo al humano" es opinión pura. Por
PRINCIPLE-013 esas políticas van a configuración con autoridad declarada, no
hardcodeadas en el worker.

**Estado:** DIFERIDA por decisión del founder. No rechazada, no resuelta. No
tratar como cerrada.

---

### R6 — Learning es un subsistema escondido en una línea

**Qué afirma:** §5 del Slice 5 del documento resume learning como "incident →
proposal → refutación → confirmación → activation receipt → el run siguiente
usa la versión nueva". El plan del repo lo pliega dentro del cutover de S4.

**Falla:** eso es prácticamente otro producto. Está bien que vaya último; está
mal creer que está especificado. Plegarlo dentro de S4 lo hace parecer más
chico de lo que es.

**Resolución:** confirmado por el founder — al final del todo. Debe declararse
como trabajo no especificado, no como un ítem de slice.

**Estado:** ACEPTADA.

---

## 2. Qué NO se refuta

Estas decisiones se sostienen y no deben reabrirse:

- Candidate Integration fast-forward-only, con CAS sobre expected target SHA.
- `integrateCandidate` y `completeTask` como steps separados unidos por
  `IntegrationReceipt`. Es la parte más madura del diseño: la única forma
  honesta de sobrevivir un crash entre un efecto externo irreversible y una
  transición de estado. La UI mostrando `Integrado` ≠ `Completado` es la
  consecuencia correcta, no un detalle cosmético.
- Dos principals externos (human, agent) con `DelegationGrant` acotado,
  expirable y revocable; human-interface nunca impersona al humano; las
  operaciones reservadas quedan como propuestas tipadas hasta confirmación del
  payload exacto.
- MCP dentro del boundary del backend, derivado del mismo operation registry
  que HTTP.
- Postgres desde el primer slice; sin adapter SQLite target ni dual-write.
- Un solo delivery activo por repositorio en v1.
- Declarar el sandbox v1 como aislamiento operativo y detección de escape, no
  como sandbox adversarial. La honestidad explícita es correcta y debe
  mantenerse tal cual está redactada.
- Mismo repositorio, sin repo nuevo — reforzado por D92, que elimina el único
  costo que esa decisión tenía.

---

## 3. Acciones para el agente autor del documento

1. Corregir la afirmación de simplicidad de la recomendación final (R4) y
   adoptar el conteo de tablas al cierre de S3 como gate.
2. Reescribir §19, §21 y §22 según D92: sin convivencia, sin cutover
   capability-by-capability, sin snapshot sellado, sin characterization ni
   equivalence tests contra el legacy.
3. Mover el retiro del legacy de Slice 5/§20 a un paso previo a Slice 0.
4. Marcar learning como trabajo no especificado, fuera de la numeración de
   slices.
5. Declarar el documento como derivado del spec `architecture-2026-07-23/`, o
   retirarlo (R1).
6. No reabrir R2 (OpenCode validado) ni las decisiones de la sección 2.
7. No cerrar R5: está diferida, no resuelta.

---

## 4. Segunda verificación — R7–R12

Esta pasada se hizo contra los archivos target-v2, no contra su resumen.

### R7 — Conteos, waves, scopes y migrations sí coinciden

Se confirmaron 30 packages, 213 acceptance IDs originales, 38 requirements
originales, 20 waves, DAG sin ciclos, scopes paralelos disjuntos, `src/`
intacto y migration prefixes preasignados/monótonos. Esta evidencia positiva
se conserva aunque D94 agregue requirements/acceptances nuevos.

**Estado:** CONFIRMADA.

### R8 — Dead end de sprint por task bloqueada

Attempts exhausted/review rejected dejaban task blocked, cancel sólo admitía
unstarted y sprint outcome exigía completion de todo lo no cancelado. No
existía operación replan/cancel implementada.

**Estado:** ACEPTADA → D94. Blocked ofrece replan/abandon; `abandoned` conserva
historia y permite outcome explícitamente desviado.

### R9 — “Siguiente ready” sin orden

Worker y reorder no compartían un orden autoritativo; retry podía hambrear o
estancarse según un `ORDER BY` inventado.

**Estado:** ACEPTADA → D94. Orden total:
dependencies→position→createdAt→taskId; retry conserva position con budget y
blocked libera el slot.

### R10 — Coverage manual y regla de duplicados incorrecta

La matriz prohibía reutilizar un acceptance entre requisitos aunque hacerlo es
válido, contenía mappings semánticos erróneos y el check reportado no validaba
su propia regla.

**Estado:** ACEPTADA. Coverage source vive en cada PKG; `COVERAGE.md` se genera.
Se permite compartir acceptance y se prohíbe sólo repetir el mismo par
requirement+acceptance. `PKG-402-AC8` prueba REQ-027; REQ-038 queda probado por
`PKG-402-AC7`.

### R11 — Grafo duplicado y divergente

ASCII, waves y STATUS repetían blockers a mano; el ASCII dibujaba
301/302/303 como siblings pese a que la cadena real era estricta.

**Estado:** ACEPTADA. `plan-manifest.json` es la única fuente. `PLAN.md` se
genera; STATUS sólo guarda progreso; package blockers son mirrors validados.

### R12 — D93 ocupado

El contrato pedía proponer D93 aunque D93 ya existía.

**Estado:** ACEPTADA. La próxima decisión disponible es D95.
