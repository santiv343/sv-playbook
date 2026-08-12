# Implementation Package Guide

Este documento aplica a todos los `PKG-*`.

## Inputs obligatorios

Antes de actuar, el agente lee completos:

1. `docs/superpowers/specs/architecture-2026-07-23/implementation-contract.md`;
2. este guide;
3. `plan-manifest.json`;
4. su package;
5. los completion receipts de todos sus blockers en el manifest.

No es necesario leer el audit D1–D92 salvo que el package lo indique.

El agente puede crear únicamente su receipt en
`docs/superpowers/plans/target-v2/receipts/PKG-xxx.md` además de su
`Write scope`. No modifica `STATUS.md`: el integrador lo actualiza después de
verificar e integrar el package.

## Trabajo en Git

- Un worktree/branch por package: `target-v2/pkg-xxx-<slug>`.
- Base: commit integrado que contiene todos los blockers.
- No incorporar cambios de packages no bloqueantes.
- No editar fuera de `Write scope`.
- Si necesita un shared file no autorizado, detenerse y pedir al integration
  package que exponga un extension point.
- Commits pequeños con package ID.

## TDD y evidencia

Cada acceptance criterion usa ID `PKG-xxx-ACn`.
Cada package declara `Coverage source`; `COVERAGE.md` se genera desde ahí.
Una acceptance puede probar más de un requisito. El mismo par
requirement+acceptance no puede repetirse.

El completion receipt incluye:

```text
Package:
Base SHA:
Result SHA:
Acceptance:
  AC1: command + exit + evidence
  ...
Files changed:
Migrations:
Public contracts:
Deviations:
Residual risks:
Suggested follow-ups:
```

`Deviations: none` sólo es válido si no hubo ninguna. Una desviación de
arquitectura no se acepta dentro del receipt: activa una stop condition.

RED evidence debe demostrar el comportamiento faltante antes de GREEN. Tests
escritos después sin RED explícito no cierran el package.

## Commands mínimos

Siempre:

```text
node docs/superpowers/plans/target-v2/generate-plan.mjs --check
npm run format:check
npm run lint
npm run typecheck
npm run test
npm run verify
```

Packages con Postgres ejecutan sus integration tests contra Postgres real.
Packages frontend ejecutan component tests. Slice gates ejecutan Playwright.

Si un command excede el timeout configurado, capturar el proceso/component
exacto; no repetir `verify` opacamente ni declararlo green.

## Storage

- Una migration por package cuando el package posee tablas.
- Filename prefix reservado por el package.
- No modificar migrations integradas.
- No agregar tabla fuera del schema manifest sin arquitectura review.
- No usar JSONB para eludir FK, unique, check o lifecycle explícito.

## Contracts y composition

Feature package puede crear sólo:

- `packages/contracts/src/<feature>/`;
- su backend module;
- su frontend feature;
- tests/fixtures de su feature.

No modifica exports/routes globales. Exporta un plugin/route descriptor
autocontenido. El slice integration package:

- conecta exports;
- registra routes;
- actualiza app composition;
- actualiza schema budget;
- resuelve incompatibilidades sin cambiar decisiones.

## Stop conditions universales

Detenerse si:

- el contract y el package se contradicen;
- falta una decisión humana;
- el blocker no está realmente integrado;
- el write scope requiere pisar cambios ajenos;
- sólo puede pasar acceptance usando legacy/CLI/DB manual;
- una operation agent obtiene human/system authority;
- un efecto externo carece de probe/reconcile;
- se requiere crear un segundo engine/event stream;
- una tabla extra no tiene manifest completo;
- el cambio implementa learning/policy/multi-user/sandbox adversarial de pasada;
- tests existentes fallan por una causa no atribuible al package.

Detenerse con evidencia es un resultado correcto. No usar `force`, borrar
estado ajeno o ensanchar scope.

## Revisión

Reviewer verifica:

- todos los criterios;
- write scope;
- dependency rule;
- authority;
- invariantes Postgres;
- idempotency/recovery;
- ausencia de vocabulario prohibido;
- que el package no agregó mecanismo sin consumer.

No aprobar por estructura o cobertura solamente: debe demostrar el recorrido
observable descrito.
