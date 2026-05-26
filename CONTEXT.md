# Code Development Agent System

A system for planning, executing, reviewing, and governing software changes through specialized agents. It exists to turn a bounded development request into a traceable, reviewable code delivery workflow.

## Language

**Development Task**:
A bounded software change request against exactly one repository and one target branch, carrying an objective, constraints, relevant context, and acceptance criteria.
_Avoid_: Prompt, ticket, job

**Orchestrator Agent**:
The controlling agent that owns a Development Task end-to-end, deciding which specialist acts next, how state advances, and when to retry, escalate, or stop.
_Avoid_: Coordinator bot, manager

**Specialist Agent**:
An agent with a narrow responsibility inside a Development Task, invoked by the Orchestrator Agent to produce a specific artifact or decision.
_Avoid_: Worker, sub-bot

**Pull Request Candidate**:
A reviewable delivery artifact for a Development Task, combining a proposed code change, its target branch, change summary, test evidence, and risk notes.
_Avoid_: Patch dump, direct-to-main change

**Core Pipeline**:
The fixed sequence of stages a Development Task normally flows through: clarification, research, planning, implementation, testing, review, and PR assembly.
_Avoid_: Free-form swarm, ad hoc graph

**Ephemeral Workspace**:
An isolated, task-scoped execution environment created for exactly one Development Task, containing the checked-out code, runtime dependencies, tool access, and execution evidence.
_Avoid_: Shared workspace, long-lived sandbox

**Approval Gate**:
A control point where a Development Task must satisfy repository policy or receive human approval before performing a higher-risk state transition or side-effecting action.
_Avoid_: Silent auto-run, unrestricted execution

**Human Handoff**:
A deliberate pause in a Development Task where control passes from the system to a human for clarification, approval, or final review before the task may continue.
_Avoid_: Always-on pairing, unbounded chat loop

**Repository Profile**:
A repository-scoped policy and capability record that tells the system how a specific codebase must be checked out, analyzed, tested, governed, and delivered.
_Avoid_: Ad hoc repo prompt, implicit repo rules

**Task Run**:
One orchestrated execution attempt of a `Development Task`, including its stage history, agent decisions, and terminal outcome.
_Avoid_: Session, chat

**Execution Evidence**:
The auditable record produced during a `Task Run`, such as command logs, diffs, test reports, agent summaries, and approval decisions.
_Avoid_: Misc output, scratch notes

**Execution Plan**:
The versioned change strategy for a `Development Task`, defining intended edits, validation steps, assumptions, and open risks before code is modified.
_Avoid_: Vague idea, ad hoc todo list

**Context Packet**:
The curated set of task, repository, artifact, and memory evidence given to one agent run so it can act within a bounded context window.
_Avoid_: Full repo dump, raw chat history

**Memory Record**:
A reusable summary written from validated task evidence and later recalled to help future task runs in the same repository.
_Avoid_: Raw thought trace, unverified note

## Example dialogue

Dev: "This request touches the payment service and the admin portal. Is that one Development Task or two?"

Domain expert: "Two, unless both changes must land together on the same repository and target branch."

Dev: "So a vague feature request from product is not yet a Development Task?"

Domain expert: "Correct. It becomes a Development Task only when the target repo, branch, scope, and acceptance criteria are explicit."

Dev: "When the test step fails, does the Test Agent decide what happens next?"

Domain expert: "No. The Test Agent reports a result. The Orchestrator Agent decides whether to retry, send the task back to another Specialist Agent, or escalate to a human."

Dev: "What is the normal output of a completed Development Task?"

Domain expert: "A Pull Request Candidate. The system may also produce analysis-only outputs, but they are not the default path."

Dev: "Can different repositories define completely different agent graphs?"

Domain expert: "No. They share one Core Pipeline. Repository policy may insert extra specialist checks, but the main stages stay stable."

Dev: "Why not let multiple Development Tasks share the same cloned repository to save setup time?"

Domain expert: "Because isolation matters more. Each Development Task gets its own Ephemeral Workspace so its code changes, commands, and evidence stay auditable and reversible."

Dev: "Can any Specialist Agent just push code or call external systems when it thinks the task is ready?"

Domain expert: "No. Higher-risk actions cross an Approval Gate, where repository policy or a human decides whether that action is allowed."

Dev: "Does a human need to stay in the loop throughout the whole task?"

Domain expert: "No. The system is AFK-first. Humans re-enter only through a Human Handoff, such as clarification, approval, or final review."

Dev: "How does the system know whether a repository uses pnpm, turbo, or custom checks?"

Domain expert: "It does not guess. Each onboarded repository provides a Repository Profile that defines its commands, policies, and required gates."

Dev: "If the first implementation attempt fails and we retry, is that the same run?"

Domain expert: "It is the same Development Task, but a distinct Task Run or stage attempt, and its logs become part of the Execution Evidence."

Dev: "Does every agent see the whole repository and all prior messages?"

Domain expert: "No. Each run gets a Context Packet sized for its stage, and only validated summaries become reusable Memory Records."
