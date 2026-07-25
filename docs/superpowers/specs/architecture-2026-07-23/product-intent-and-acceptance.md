# Intención de producto y aceptación

← [índice](README.md) · autoridad: VISION/HJ-001–HJ-004/HJ-014/HJ-015/D87/D90–D94

## Objetivo

El founder expresa intención y decisiones irreducibles. El sistema conserva
contexto, planifica, refuta, delega, observa, recupera, verifica, revisa,
integra y completa tasks sin exigir operación manual mecánica. Learning es una
capacidad futura y no forma parte de la aceptación de esta versión.

Frontend es el canal. Human-interface traduce conversación en proposals y
operations autorizadas. Backend es la autoridad durable y coreógrafo
determinista. Agentes aportan semántica, no autoridad compartida.

## Tracer obligatorio

`project/intent → human-interface → planner → refuter → human acceptance →
sprint/tasks → implementer → candidate → reviewer → verify →
Candidate Integration → task completion → human sprint outcome`

## Matriz mínima

| Paso | Autoridad | Estado durable | Gate |
|---|---|---|---|
| intent | human | project + intent versions | CAS y provenance |
| conversación | human-interface agent | conversation + grant | sin impersonación |
| plan | planner | planning artifact | intent exacto |
| refutation | refuter | accumulated bundle | session independiente |
| aceptación | human | proposal + confirmation | digest/version exactos |
| tasks | backend | sprint/tasks | materialización idempotente |
| delivery | implementer | attempt/workspace/candidate | sandbox + scope |
| review | reviewer | verdict | no self-review, candidate exacto |
| integración | backend | IntegrationReceipt | verify + FF-only CAS |
| completion | backend | TaskCompletionReceipt | receipt compatible |
| resultado final | human | sprint outcome artifact + proposal | digest/version exactos |

## Human-interface acceptance

- Puede mantener conversación multi-turno y recuperar project/intent.
- Reads/requests delegables se auditan como agent + grant.
- Amend/accept/reject reservados requieren proposal tipada y un click humano.
- Nunca recibe secret humano ni aparece como actor human.
- Reduce preguntas repetidas; no oculta incertidumbre.

## Visibilidad

Frontend debe mostrar:

- intent/plan revisions y diffs;
- findings/refutation;
- inbox de proposals;
- sprint/tasks y attempts;
- candidate/reviewer/verify evidence;
- estados Verificando, Integrando, Integrado y Completado;
- unavailable/stale/error con source/freshness;
- recovery action válida por estado;
- blocked task con replan/abandon y evidencia preservada;
- sprint outcome report y decisión final accepted/changes-requested.

## Calidad

Acceptance del producto requiere:

- restart después de cada durable boundary;
- crash injection alrededor de cada efecto;
- tests de asignación, write-set, escape detection, environment y cleanup,
  sin afirmar containment adversarial;
- independencia planner/refuter/reviewer;
- ninguna transición basada sólo en output del agente;
- ninguna demo por CLI/DB;
- backup restaurable;
- cero legacy runtime desde el Target Reset;
- rechazo del outcome crea corrección trazable sin rollback Git silencioso.

## Métrica

North star: human touches por task aceptada, p50/p95, junto con rejection,
reopen, incident y repeated-request rate. Touches se derivan de eventos
tipados: proposal presentada, confirmación/rechazo, amendment, override y
checkpoint. Reducir touches nunca permite esconder uncertainty o empeorar
quality guards.
