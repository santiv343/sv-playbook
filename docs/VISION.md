# Vision — what sv-playbook is and why it exists

> The preserved source of the product's *why*. The implementation contract
> (`docs/superpowers/specs/architecture-2026-07-23/implementation-contract.md`) is WHAT the
> target machine must be; the execution plan (`docs/superpowers/plans/target-v2/PLAN.md`) is
> HOW it gets built; **this is WHY the machine is shaped the way it is.** A PM (human or
> agent) reads this to inherit the product's mind. Nothing important about the vision lives
> only in a chat or one person's memory (PRINCIPLE-003).

## The thesis

sv-playbook is a system for **encoding a builder's judgment — product and engineering — into
layered, versioned, mechanically-enforced rules and taste, so a team of agents can execute
that intent at scale: consistently, learning from every error, and needing the human only for
genuinely new judgment, which it then absorbs.**

It is not "a Jira with agents." It is the substrate that lets a person build software through
agents without the quality collapsing to the agents' floor.

## The pattern it makes explicit

Everything here was discovered by repeating one loop until it became a system:

- An agent does something wrong (fabricates a SHA, wanders scope, deletes state, forgets to close).
- Instead of scolding, we build a **rail** so it can't happen again.
- The rail is mechanical, so it doesn't depend on any agent remembering or being honest.

**Incident → rail.** Every feature in FEATURES.md exists because a real problem demanded it.
The product is the accumulation of those rails plus the encoded judgment behind them.

## Three embodiments of one mind

The roles are not a division of labor — they are the builder's judgment, specialized:

| Role | Is the builder's… | Holds |
|------|-------------------|-------|
| **PM** | product brain | what to build, why, priorities, what's shippable, which tier |
| **TL / orchestrator** | engineering brain | how to build, the quality bar, conventions, the rails |
| **Implementers / reviewers** | hands & conscience | execute the rails; catch violations |

The layers **review each other** — each sees the others' blind spots (PM over-scopes → TL
pushes back; TL over-engineers → PM pushes back on value; implementers surface ground truth →
the plan changes). One judgment, triangulated by three specialists.

## The two pillars

1. **Encode the judgment (the taste ledger).** What the builder likes, would say yes/no to,
   values — becomes first-class, consultable, versioned data that review enforces. It stops
   living in a head or an agent's memory. Every decision is captured as a reusable preference;
   never asked twice. The human's involvement asymptotically approaches zero.

2. **Explicit opinion authority (shareability).** For this to be a product and not one person's
   tool, the **engine** carries no personal opinion. Every opinion has one declared authority:
   committed repo policy for offline build/verify, versioned activated runtime configuration
   for live behavior, environment/secret references for credentials, or a first-class versioned
   semantic catalog when it has its own lifecycle. Mirrors are derived and drift-checked.

## The maturity ladder

Every rule travels: **prose** (an agent must remember) → **gate** (the runtime enforces) →
**config** (each instance chooses). Only *opinions* reach the config rung; universal
**invariants** stay in the engine. Where a rule sits tells you its next move. Most of the
early work is prose → gate; making the product shareable is gate → config.

## The invariants (the engine's spine — never configurable)

- **The application boundary is the sole authority.** Frontends, MCP, workers, agents, and
  automation invoke declared application capabilities. They never write owned state, invent
  transitions, or duplicate rules around the application. A missing capability is a task,
  never a shortcut.
- **Verify, never trust.** The runtime captures evidence and runs the checks itself; an agent's
  self-report is never believed. Verify beats assertion, always.
- **No dead ends.** Every error has a non-destructive exit. Durability is backups (primary) +
  a git reconstruction floor; the runtime never destroys state.
- **Nothing important lives only in a session.** Product intent and policy are committed;
  operational state and evidence are durable, backed up, and reconstructible without a provider
  conversation. Storage technology is an adapter, not part of the invariant.
- **Single source for every fact.**

## The north star

- **Human touches per unit of work → 0.** Measured by escalations trending down as judgment
  is absorbed.
- **The moat is the accumulated judgment**, not the CLI code. A competitor copies the code;
  they cannot copy the rails-born-of-incidents and the encoded taste. The longer it runs, the
  more irreplaceable it becomes.
- **The founder can ship what the agents built without having touched the code** — and it
  meets their bar. The day that's true, the product has proven itself.

## Product acceptance — the journey that must work

The architecture is only a means. The product is accepted when one complete journey works:

1. The human explains intent once to `human-interface`.
2. `planner` turns approved intent into versioned work; an independent `refuter` challenges
   important plans before delivery. Only unresolved product/risk decisions return to the human.
3. Runtime persists the plan, dispatches isolated implementers, monitors progress, retries or
   recovers, verifies objective facts, and cleans up without human commands.
4. An independent reviewer evaluates an immutable candidate; runtime re-verifies and performs
   fast-forward-only Candidate Integration, then records task completion as a separate step.
5. The human surface shows authoritative status, provenance, pending decisions, evidence, live
   diagnostics, changed files, usage/cost, CI, and health without presenting agent prose as fact.
6. After a process crash or a new provider session, work resumes from durable state without the
   human repeating intent.
7. A correction or incident can become a proposed rail, test, policy, or taste change, receive
   the required human/refuter review, and apply to later runs with an activation receipt.

The measurable outcome is fewer human touches per accepted task while acceptance quality and
truthfulness remain at the configured bar. A backend, database, UI, or MCP server that cannot
prove this journey is infrastructure, not a successful product.

## The proving ground

**Aurora, at TIER-3 (maximum strictness, zero exceptions), is the test.** Applying the fully
mechanized, fully strict engine to the real product answers the only question that matters:
does the encoded judgment produce something the builder would ship? If yes, the thesis holds.

## Real-time transparency (a first-class requirement, not a nicety)

The builder must be able to see what every agent is doing **second by second** — the board,
each task, and on opening a task: a redacted live transcript/diagnostic stream, files being
modified (and whether they stayed in scope), event timeline, evidence captured, verify status,
the PR and its CI, usage/cost, and a health signal. Raw provider output is explicitly marked
unverified and may remain ephemeral; normalized events and final receipts are durable. "I need
real data all the time" is a requirement, because trust comes from visibility, not faith.
