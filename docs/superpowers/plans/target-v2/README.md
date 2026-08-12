# sv-playbook target v2 — implementation manifest

**Status:** READY FOR IMPLEMENTATION

**Authority:** D90–D94

**Normative contract:**
[implementation-contract.md](../../specs/architecture-2026-07-23/implementation-contract.md)

Este directorio reemplaza el plan D89/D90 anterior. Contiene packages locales,
no GitHub Issues. Cada package puede entregarse a un agente junto con:

1. [implementation-contract.md](../../specs/architecture-2026-07-23/implementation-contract.md);
2. [PACKAGE-GUIDE.md](PACKAGE-GUIDE.md);
3. el archivo `PKG-xxx` asignado.

Con esos tres documentos el agente no necesita contexto de chat.

## Fuentes y vistas

- [plan-manifest.json](plan-manifest.json): única fuente del grafo, waves,
  blockers y filenames.
- `Coverage source` dentro de cada `PKG-*`: única fuente de su mapeo
  requirement→acceptance.
- [PLAN.md](PLAN.md): waves, blockers y catálogo generados.
- [COVERAGE.md](COVERAGE.md): cobertura generada.
- [STATUS.md](STATUS.md): sólo progreso mutable; no repite dependencias.
- [IMPLEMENTER-HANDOFF.md](IMPLEMENTER-HANDOFF.md): prompt listo para el
  implementador/orquestador.
- [receipts/README.md](receipts/README.md): formato y ubicación de evidencia.

Regenerar o comprobar:

```text
node docs/superpowers/plans/target-v2/generate-plan.mjs --write
node docs/superpowers/plans/target-v2/generate-plan.mjs --check
```

## Reglas de ejecución

- No tomar un package hasta que todos sus blockers en `plan-manifest.json`
  estén integrados.
- Packages de la misma wave pueden correr en worktrees paralelos.
- Un agente modifica sólo su `Write scope`.
- El integration package de cada slice es el único dueño de composition roots,
  route tables globales, schema budget y E2E del slice.
- Todo package usa TDD RED→GREEN y adjunta output literal.
- Si el contract impide implementar, detenerse; no cambiar arquitectura.
- Un package no implementa learning, multi-user, sandbox adversarial, múltiples
  deliveries, merge/squash o policies generales.
- No se usa código/runtime legacy después de `PKG-000`.
- `generate-plan.mjs --check` es gate documental obligatorio.

No existe Slice 5. Learning se especificará después de S4.
