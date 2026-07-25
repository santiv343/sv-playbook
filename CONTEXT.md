# Agent Operations

sv-playbook exists so a team can delegate the coordinated operation of AI agents without making chat sessions the source of process truth or authority.

## Language

**sv-playbook App**:
The complete product through which a Human delegates and observes coordinated agent work. It includes the Backend and any optional Human or Agent clients.
_Avoid_: Runtime, methodology, CLI

**Backend**:
The persistent application authority that owns operational state, exposes Human- and Agent-facing use cases, and executes deterministic lifecycle work.
_Avoid_: Runtime Host, CLI wrapper, generic HTTP façade

**Runtime**:
The internal Backend subsystem that coordinates, constrains, observes, and recovers durable agent work.
_Avoid_: The complete product, frontend, methodology

**Agent Execution**:
The Backend capability that prepares a run-scoped context, workspace or conversation, MCP capability, and Harness invocation. It is an internal boundary, not a separate service or authority.
_Avoid_: Agent Runtime service, dispatch, individual Agent

**Operational Store**:
The authoritative persistent state of a running sv-playbook App instance. Only the Backend has application credentials to mutate it.
_Avoid_: Repository source files, test database, verification fixture

**Methodology**:
The configurable rules, roles, quality criteria, and working practices enforced or surfaced by the Runtime. It is part of the product, not the whole product.
_Avoid_: Runtime, control plane

**Human Interface**:
The strategic agent role that works directly with the Human on product, priorities, architecture, and durable decisions. Its identity and state persist, while model sessions are disposable and activated only when needed.
_Avoid_: Delivery Orchestrator, implementer

**Context Pack**:
The minimum role- and run-scoped input compiled by the Runtime: charter, scope, applicable decisions and principles, dependency contracts, and required reports, with references for deeper inspection.
_Avoid_: Full conversation history, unscoped memory dump

**Handoff Report**:
A schema-validated transfer between roles containing outcomes, evidence references, deviations, risks, open questions, and pending decisions. It is the operational handoff; raw conversation is not.
_Avoid_: Chat transcript, unsupported status claim

**Runtime Capability**:
A typed, role-authorized control operation executed and evidenced by the Runtime. An Agent may request it and interpret its immutable result, but never becomes responsible for its execution or truth.
_Avoid_: Prompt instruction, agent-reported command, ambient shell authority

**Agent**:
A running session that combines a Role with a Harness, model, tools, workspace, and RunSpec. It may use native tools for its private inner loop; shared authority and final mechanical evidence remain with the Runtime.
_Avoid_: Role, raw LLM call, provider

**Harness**:
The executable agent environment, such as Codex CLI, Claude Code, OpenCode, an ACP agent, or an embedded Agent SDK.
_Avoid_: Model, Role, Runtime

**Agent Gateway**:
The internal adapter boundary through which the Runtime starts, resumes, observes, interrupts, and collects structured reports from external or embedded agents.
_Avoid_: Custom agent loop, provider-specific business logic

**Intent Contract**:
The Human-approved interpretation of what should be achieved: problem, desired outcome, audience, examples and counterexamples, boundaries, constraints, priorities, chosen trade-offs, observable success, open questions, and assumptions. It distinguishes human-stated facts from inferred or proposed content and governs planning without forwarding the full discovery conversation.
_Avoid_: Raw prompt, technical implementation plan, unconfirmed inference

**Implementer**:
An execution role responsible for producing a scoped change and its test evidence for one task.
_Avoid_: Planner, Human Interface

**Reviewer**:
An independent judgment role responsible for evaluating a proposed change and its tests against requirements, principles, and risk.
_Avoid_: Implementer, merge automation

## Example Dialogue

> **Human:** The product must resume work without me restating prior decisions.
>
> **Human Interface:** I will record that product decision and turn it into approved work.
>
> **Runtime:** I will preserve state, apply deterministic gates, and perform the operational transitions around their judgment.
