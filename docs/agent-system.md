# Code Development Agent System Design

This document describes a GitHub-first internal platform for running software delivery work through specialized agents. A user submits a `Development Task`, the system executes the fixed `Core Pipeline` inside an `Ephemeral Workspace`, and the default success artifact is a `Pull Request Candidate`.

## Product shape

- Audience: one engineering organization operating its own repositories
- Frontend: `Next.js + Hero UI`
- Backend: TypeScript control plane with separate API and worker runtimes
- Source host for v1: GitHub only
- Execution model: AFK-first with explicit `Human Handoff` and `Approval Gate` points

## Goals

- Turn a bounded coding request into a reviewable pull request workflow
- Keep task state predictable enough for automation, replay, and audit
- Make repo-specific behavior policy-driven through `Repository Profile`
- Support long-running tasks without coupling execution to the web runtime

## Non-goals for v1

- Multi-tenant SaaS
- GitLab, Gitea, or Bitbucket support
- Direct pushes to protected branches
- Production deployment automation
- User-authored arbitrary agent graphs

## Proposed repository structure

```text
/
|- apps/
|  |- web/                     # Next.js + Hero UI control plane
|  |- api/                     # TypeScript HTTP API, auth, webhooks, SSE
|  \- worker/                  # Orchestrator and specialist execution
|- packages/
|  |- contracts/               # Shared types, schemas, enums
|  |- agents/                  # Agent definitions and prompt builders
|  |- react-runtime/           # Bounded thought-action-observation loop
|  |- tool-registry/           # Function/tool schemas and dispatch
|  |- context-manager/         # Retrieval, ranking, summarization, token budgets
|  |- memory-system/           # Task and repository memory
|  |- policy-engine/           # Approval gates and repository policy rules
|  |- github-adapter/          # GitHub App, PR, branch, comment integration
|  |- workspace-runner/        # Ephemeral workspace lifecycle
|  |- artifact-store/          # Logs, diffs, reports, snapshots
|  |- llm-gateway/             # Model provider abstraction
|  \- repository-profiles/     # Profile parsing and validation
|- docs/
|  |- adr/
|  |- agent-system.md
|  |- agent-runtime.md
|  |- llm-gateway.md
|  |- tool-catalog.md
|  \- agent-catalog.md
\- CONTEXT.md
```

## Runtime architecture

### Web application

`apps/web` is the operator-facing UI built with Hero UI. It is responsible for:

- creating `Development Task` records
- showing task status, stage history, agent output, approvals, and artifacts
- editing and validating `Repository Profile` data
- rendering live logs and PR candidate diffs
- handling approval and review actions

### API service

`apps/api` is the synchronous control plane. It is responsible for:

- authentication and session management
- CRUD for tasks, repository profiles, approvals, artifacts, and task comments
- GitHub webhooks
- SSE endpoints for live task updates
- policy evaluation requests that do not require heavy execution
- enqueueing task work for the worker

### Worker service

`apps/worker` owns long-running orchestration:

- creates and destroys `Ephemeral Workspace` instances
- runs the `Orchestrator Agent`
- invokes `Specialist Agent` stages in order
- assembles stage-scoped context packets
- hydrates and persists task and repository memory
- runs bounded ReAct loops inside each stage
- dispatches validated function/tool calls
- executes repository commands allowed by policy
- captures logs, diffs, test evidence, tool traces, and prompt summaries
- pauses at `Approval Gate` or `Human Handoff`
- assembles `Pull Request Candidate` artifacts

### Supporting infrastructure

- `PostgreSQL`: system of record for tasks, agent runs, approvals, and audit events
- `Redis`: queueing and short-lived orchestration locks
- `Object storage`: command logs, diffs, test reports, prompt outputs, screenshots
- `GitHub App`: repository installation, branch push, PR creation, comment sync
- `Container runner`: isolated task-scoped workspaces for code execution
- `LLM providers`: OpenAI and Anthropic accessed through a shared gateway interface
- `Vector index`: retrieval over repository summaries, prior task evidence, and reusable memory

## Agentic runtime layers

The platform has two separate control layers:

- `Workflow layer`: the `Orchestrator Agent` advances a task through the fixed `Core Pipeline`
- `Planning layer`: the `Planning Agent` produces and revises the `Execution Plan`
- `ReAct layer`: inside a stage, the active agent runs a bounded thought-action-observation loop
- `Tool layer`: all side effects and repository interactions happen through validated function/tool calls
- `Model layer`: the `llm-gateway` hides provider-specific model protocol differences
- `Context layer`: the `Context Manager` decides what fits into the model input window
- `Memory layer`: the `Memory System` recalls prior evidence and stores reusable knowledge

These layers solve different problems. The top-level workflow decides *which stage runs next*. The ReAct runtime decides *which tool to call next inside the current stage*.

## Explicit support for ReAct, tool calling, context, memory, and planning

Canonical provider integration rules live in `docs/llm-gateway.md`.

### Workflow

The workflow is the fixed `Core Pipeline`. It is explicit, stateful, and owned by the control plane.

### Planning

Planning is a first-class stage, not an incidental side effect. Every implementation attempt should begin from a versioned `Execution Plan` containing:

- intended code changes
- expected files or modules
- validation steps
- open risks and assumptions
- optional agent recommendations

### ReAct

Each agent stage runs a bounded ReAct loop:

1. inspect the stage objective and current context packet
2. choose the next tool call or terminate with a decision
3. observe the tool result
4. update working memory and continue until the stage finishes or the budget is exhausted

The runtime stores tool actions, observation summaries, and final rationales. It should not persist raw private chain-of-thought.

### Function calling / tool calling

All tools are exposed as typed functions with schema validation, policy classification, timeout policy, and artifact capture. An LLM may request a tool call, but the runtime decides whether that call is allowed and how it is executed.

### Context window management

The platform does not dump the whole repository into the model. The `Context Manager` builds a stage-scoped context packet from ranked evidence and enforces token budgets per stage and per agent.

### Memory

Memory is explicit and layered:

- working memory: step-local observations inside one agent run
- task memory: plans, findings, failures, approvals, and artifacts for one `Development Task`
- repository memory: reusable knowledge such as build quirks, file ownership hints, recurring failure patterns, and stable architecture summaries

## End-to-end flow

1. A user selects an onboarded repository and creates a `Development Task`.
2. The API snapshots the active `Repository Profile`, validates required fields, and stores the task in `draft`.
3. When the task is submitted, the API transitions it to `queued` and pushes a job to the worker.
4. The worker creates an `Ephemeral Workspace`, checks out the target branch, and invokes the `Orchestrator Agent`.
5. The `Orchestrator Agent` advances through the `Core Pipeline`:
   `Clarification -> Research -> Planning -> Implementation -> Testing -> Review -> PR`
6. Before each stage starts, the `Context Manager` builds a context packet from the task brief, repository profile, prior artifacts, retrieved memory, and relevant repository evidence.
7. The active agent runs a bounded ReAct loop against the approved tool registry until it either finishes, requests a handoff, or hits a budget or policy limit.
8. Optional policy-driven agents such as `Security`, `Performance`, or `Documentation` may be inserted before final PR assembly.
9. Any high-risk action hits an `Approval Gate`. Missing information or repeated failures trigger a `Human Handoff`.
10. The `PR Agent` assembles the branch, title, summary, evidence, and risk notes into a `Pull Request Candidate`.
11. The task ends in `pr-ready`, `completed`, `blocked`, `failed`, or `cancelled`.

## Development Task state machine

Top-level states are fixed and owned by the control plane, not by individual agents:

```text
draft
-> queued
-> clarifying
-> researching
-> planning
-> implementing
-> testing
-> reviewing
-> awaiting-approval
-> awaiting-human
-> pr-ready
-> completed
```

Exceptional states:

- `blocked`: cannot proceed without external information or repo changes
- `failed`: unrecoverable execution or policy failure
- `cancelled`: user or policy terminated the task

Transition rules:

- optional agents do not create new top-level states
- a failed test usually routes back to `implementing`
- a missing requirement routes to `awaiting-human`
- an approval request routes to `awaiting-approval`
- `pr-ready` means the candidate exists and awaits final human decision

## In-stage ReAct execution model

Inside one workflow stage, the runtime executes a bounded ReAct loop rather than a second free-form workflow.

### Step lifecycle

1. load the stage objective, tool permissions, context packet, and memory recall set
2. ask the model for either a tool call or a terminal decision
3. validate the proposed function call against the tool registry
4. execute the tool if policy allows it
5. summarize the observation into working memory
6. repeat until the stage terminates

### Termination conditions

- stage returned a valid terminal decision
- ReAct step budget exhausted
- required approval not yet granted
- required human clarification missing
- unrecoverable tool failure or workspace failure

### Runtime guardrails

- tool loops are bounded by per-agent step limits
- only tool outputs and rationale summaries are stored
- tool retries are explicit and count against the budget
- raw model reasoning is not persisted as an artifact

## Core data model

### `development_tasks`

One row per `Development Task`.

- `id`
- `title`
- `objective`
- `acceptance_criteria`
- `repository_profile_id`
- `repository_profile_snapshot`
- `target_branch`
- `status`
- `priority`
- `created_by`
- `created_at`
- `completed_at`

### `task_stage_runs`

One row per stage attempt.

- `id`
- `development_task_id`
- `stage_name`
- `attempt_number`
- `agent_name`
- `status`
- `started_at`
- `ended_at`
- `input_artifact_ids`
- `output_artifact_ids`

### `agent_runs`

Detailed invocation record for an agent call.

- `id`
- `task_stage_run_id`
- `model_provider`
- `model_name`
- `provider_request_id`
- `prompt_version`
- `input_tokens`
- `output_tokens`
- `stop_reason`
- `latency_ms`
- `decision_json`
- `context_snapshot_id`
- `react_step_count`
- `stdout_artifact_id`
- `stderr_artifact_id`

### `task_plans`

Versioned planning artifacts for a task.

- `id`
- `development_task_id`
- `plan_version`
- `source_stage_run_id`
- `plan_json`
- `status`
- `created_at`

### `tool_invocations`

One row per validated function/tool call.

- `id`
- `agent_run_id`
- `tool_name`
- `tool_call_id`
- `side_effect_class`
- `input_json`
- `status`
- `output_artifact_id`
- `duration_ms`
- `created_at`

### `context_snapshots`

The exact context packet sent into an agent run.

- `id`
- `agent_run_id`
- `stage_name`
- `budget_tokens`
- `source_manifest_json`
- `summary_artifact_id`
- `created_at`

### `memory_records`

Persisted memory entries written by the platform.

- `id`
- `scope`
- `repository_profile_id`
- `development_task_id`
- `source_artifact_id`
- `summary`
- `freshness_ref`
- `last_used_at`
- `created_at`

### `repository_profiles`

Repository-scoped capability and policy records.

- `id`
- `provider`
- `owner`
- `repo`
- `default_branch`
- `package_manager`
- `install_command`
- `lint_command`
- `test_command`
- `build_command`
- `approval_policy`
- `tool_policy`
- `context_policy`
- `memory_policy`
- `react_budget`
- `optional_agents`
- `protected_paths`
- `required_checks`

### `approval_requests`

Human or policy checkpoints.

- `id`
- `development_task_id`
- `action_type`
- `reason`
- `requested_by_agent`
- `status`
- `approved_by`
- `approved_at`

### `pull_request_candidates`

Candidate delivery artifacts.

- `id`
- `development_task_id`
- `branch_name`
- `pr_title`
- `pr_body`
- `risk_summary`
- `test_summary`
- `diff_artifact_id`

### `artifacts`

Persisted outputs for replay and audit.

- `id`
- `development_task_id`
- `kind`
- `storage_key`
- `content_type`
- `created_at`

### `audit_events`

Immutable system timeline.

- `id`
- `development_task_id`
- `event_type`
- `actor_type`
- `actor_id`
- `payload`
- `created_at`

## Repository Profile contract

The system should not infer repository rules from a loose task prompt. Every onboarded repository carries a validated `Repository Profile`.

Example:

```yaml
id: web-platform
provider: github
owner: acme
repo: storefront
defaultBranch: main
packageManager: pnpm
installCommand: pnpm install --frozen-lockfile
lintCommand: pnpm lint
testCommand: pnpm test
buildCommand: pnpm build
reactBudget:
  defaultMaxSteps: 8
  implementationMaxSteps: 14
contextPolicy:
  maxInputTokens: 24000
  maxFilesPerStage: 24
  summarizeLargeDiffs: true
memoryPolicy:
  enableRepositoryMemory: true
  allowCrossTaskRecall: true
toolPolicy:
  allowReadTools: true
  allowLocalWriteTools: true
  allowCommandExec: true
  requireApprovalForGithubWrite: true
requiredChecks:
  - lint
  - unit-tests
approvalPolicy:
  autoApproveLocalWrites: true
  requireApprovalForPush: true
  requireApprovalForPullRequest: true
  requireApprovalForWorkflowChanges: true
optionalAgents:
  - security
  - documentation
protectedPaths:
  - .github/workflows/**
  - infra/prod/**
```

## Agent roster

### Orchestrator Agent

- Owns the task end-to-end
- Selects the next stage
- Decides retries, insertions of optional agents, and handoff triggers
- Never edits code directly

### Clarification Agent

- Verifies that the task is specific enough to run
- Normalizes scope, assumptions, and acceptance criteria
- Triggers `Human Handoff` if the request is underspecified

### Research Agent

- Reads code, docs, and repository metadata
- Produces relevant file sets, architecture notes, and risk areas
- Does not edit code

### Planning Agent

- Produces a concrete change plan
- Writes or revises the versioned `Execution Plan`
- Suggests tests, rollback risks, and optional agent insertions
- Does not edit code

### Implementation Agent

- The only default code-writing `Specialist Agent`
- Applies file changes inside the `Ephemeral Workspace`
- Runs allowed local commands and records all output

### Test Agent

- Runs repository validation commands
- Produces pass/fail evidence with failing files and command logs
- Does not repair code on its own

### Review Agent

- Performs static review of the candidate change
- Flags maintainability, correctness, regression, and policy risks
- Returns approve, rework, or escalate

### PR Agent

- Assembles branch metadata, PR title, PR description, checklist, and evidence links
- Creates the final `Pull Request Candidate`
- May request approval before pushing or creating the real GitHub PR

### Optional agents

- `Security Agent`: policy-based security review
- `Performance Agent`: benchmark-sensitive repositories and hot paths
- `Documentation Agent`: required when user-facing or operator-facing behavior changes

## Agent stage contracts

Each stage receives:

- task metadata
- repository profile snapshot
- current execution plan where applicable
- context packet
- recalled memory
- tool manifest
- prior stage artifacts
- policy context
- workspace handle if code access is allowed

Each stage returns:

- structured decision JSON
- human-readable summary
- referenced artifacts
- tool call traces
- memory writes if allowed
- recommended next action

## Tool registry and function-calling model

Every executable capability is registered as a typed tool. Tools are grouped by side-effect class and policy sensitivity.

Canonical tool definitions live in `docs/tool-catalog.md`.

### Read-only tools

- `workspace.list`
- `workspace.readFile`
- `workspace.search`
- `git.diff`
- `artifact.fetch`
- `memory.search`

### Controlled local-write tools

- `workspace.applyPatch`
- `workspace.writeFile`
- `command.exec`
- `git.checkoutBranch`

### Approval-gated external tools

- `github.pushBranch`
- `github.createPullRequest`
- `github.createComment`
- `control.requestApproval`
- `control.requestHumanHandoff`

Tool contract requirements:

- strict JSON schema for arguments
- declared side-effect class
- timeout budget
- artifact mapping for stdout, stderr, diffs, or reports
- repository-policy enforcement before execution

## Context management and context window policy

The `Context Manager` builds a `Context Packet` for each stage from:

- system instructions and stage objective
- task brief and acceptance criteria
- repository profile snapshot
- accepted execution plan
- top-ranked files and code snippets
- prior stage artifacts and test failures
- recalled memory records
- relevant tool outputs from the active run

Context window policy rules:

- allocate budget by bucket rather than by append-only prompt growth
- summarize large artifacts before injection
- retrieve files and memory lazily when possible
- prefer file references and diffs over raw directory dumps
- drop low-value conversation history before dropping repository evidence

## Memory system

The platform has three memory scopes:

### Working memory

- lives inside one agent run
- stores observation summaries and unresolved questions
- discarded after the run except for summarized artifacts

### Task memory

- lives for one `Development Task`
- stores plans, failed attempts, reviewer findings, approvals, and final evidence
- used to make retries and handoffs consistent

### Repository memory

- lives across tasks for one repository
- stores validated recurring knowledge such as setup quirks, important subsystems, and common failure signatures
- refreshed when repository state changes significantly

Memory write rules:

- persist only structured summaries or validated facts
- never persist raw private chain-of-thought
- attach provenance to the source artifact or stage run
- support human deletion or invalidation when memory becomes stale

## Planning model

Planning is explicit and versioned.

- the first successful planning stage creates `Execution Plan v1`
- failed tests, review findings, or new clarifications may create later plan versions
- the `Implementation Agent` must name which plan version it is following
- the `Review Agent` may reject a change that materially diverges from the accepted plan

## Approval model

Actions that should normally cross an `Approval Gate`:

- pushing a branch to GitHub
- creating or updating a real pull request
- editing protected paths such as CI workflows or production infrastructure
- executing database migrations
- invoking external systems outside approved repo tooling

Actions that may be auto-approved by repository policy:

- local file edits
- formatting
- lint
- unit tests
- build

## Hero UI frontend design

### Primary screens

#### Task inbox

- Hero UI `Table` for active tasks
- `Chip` status filters for `queued`, `implementing`, `awaiting-approval`, `pr-ready`
- `Tabs` for all, mine, blocked, approvals
- `Snippet` or `Code` cells for branch and repository identifiers

#### New task flow

- multi-step task wizard using `Card`, `Input`, `Textarea`, `Select`, `Autocomplete`
- sections for repository, target branch, objective, acceptance criteria, risk notes
- inline preview of which approval gates and optional agents apply

#### Task detail

- top summary card with current state, assigned orchestrator run, and repo metadata
- vertical timeline for each stage attempt
- tabbed panes for `Overview`, `Plan`, `Artifacts`, `Diff`, `Logs`, `Tool Trace`, `Context`, `Memory`, `Approvals`, `PR Candidate`
- sticky action panel for approve, cancel, retry, or answer clarification questions

#### Approval queue

- list of pending `Approval Gate` requests grouped by action type
- side drawer showing agent rationale, impacted files, and test evidence

#### Repository profile console

- form editor for commands, protected paths, optional agents, approval rules, tool permissions, ReAct budgets, context budgets, and memory policy
- dry-run validator to prove the profile can bootstrap a workspace

### Realtime behavior

- SSE from the API for task events and logs
- optimistic UI only for lightweight mutations such as comments or approvals
- no client-owned orchestration logic; the browser reflects server truth

## TypeScript backend design

### API modules

- `tasks`: create, submit, cancel, retry, fetch timeline
- `repository-profiles`: CRUD, validate, version, activate
- `approvals`: grant, reject, comment
- `artifacts`: signed access to logs, reports, and diffs
- `github-webhooks`: PR events, check runs, installation changes
- `events`: SSE stream for live task updates

### Worker modules

- `orchestrator`: state transitions and stage dispatch
- `react-runtime`: bounded ReAct loop runner and termination logic
- `llm-gateway`: provider abstraction, request normalization, streaming, and error mapping
- `tool-registry`: tool schemas, routing, validation, and policy hooks
- `context-manager`: retrieval, ranking, summarization, and token allocation
- `memory-system`: task and repository memory recall, write filtering, invalidation
- `plan-manager`: versioned plan persistence and replanning triggers
- `workspace-runner`: clone, bootstrap, cleanup, snapshot
- `command-runner`: safe shell execution with policy checks
- `agent-runtime`: prompt assembly, model calls, JSON validation
- `artifact-publisher`: persist logs, reports, and summaries
- `policy-engine`: enforce `Approval Gate` and repository rules
- `provider-adapters`: GitHub push, branch, PR, comment, and check APIs

### Suggested transport and persistence choices

- HTTP JSON for control-plane APIs
- SSE for live event streams
- PostgreSQL for durable state
- Redis-backed queue for asynchronous stage execution
- S3-compatible object storage for artifacts
- pgvector or equivalent retrieval index for memory recall

## Failure and retry model

- retries are stage-scoped, not whole-task blind reruns
- tool failures are retried within bounded per-stage limits
- context over-budget conditions trigger summarization or retrieval fallback rather than prompt overflow
- repeated implementation or test failures should trigger `Human Handoff`
- workspace bootstrap failures are retriable if the repo profile is unchanged
- all retries preserve prior artifacts for audit and comparison

## Security model

- one task, one isolated workspace
- least-privilege tokens scoped to a single repository installation
- secrets never injected into the frontend
- all mutating actions logged as audit events
- tools are allowlisted per agent and repository profile
- protected paths and high-risk commands checked before execution
- raw private chain-of-thought is not stored

## Delivery milestones

### Milestone 1

- GitHub repository onboarding
- task creation and queueing
- orchestration through the fixed pipeline
- bounded ReAct runtime with read-only and local-write tools
- planning, context assembly, and task memory
- implementation, test, review, PR candidate generation

### Milestone 2

- approval queue
- repository memory and retrieval
- optional security and documentation agents
- repository profile validation and versioning

### Milestone 3

- performance agent
- richer analytics, failure heatmaps, and task replay tooling
