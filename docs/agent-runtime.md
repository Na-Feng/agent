# Agent Runtime Design

This document defines the runtime modules that sit underneath the fixed workflow. The workflow decides which stage is active. The runtime decides how the active agent reasons, which tools it may call, how context is assembled, and what memory is read or written.

## Runtime responsibilities

- execute a bounded ReAct loop inside one stage
- expose approved capabilities as typed function/tool calls
- build stage-scoped context packets that fit the model window
- read and write task and repository memory
- persist structured evidence without storing raw private chain-of-thought

## Module map

### `react-runtime`

Owns the bounded thought-action-observation loop for one agent run.

Responsibilities:

- step budgeting
- loop termination
- tool request validation handoff
- observation summarization
- final decision validation

### `tool-registry`

The source of truth for function/tool definitions.

Responsibilities:

- JSON schema validation
- per-tool timeout policy
- per-tool side-effect classification
- routing to concrete adapters
- policy-engine integration before execution

### `context-manager`

Builds the `Context Packet` for a stage.

Responsibilities:

- choose high-value files, diffs, and artifacts
- rank memory recalls
- summarize oversized inputs
- allocate token budget by bucket
- record the exact context snapshot used by a run

### `memory-system`

Persists and recalls reusable knowledge.

Responsibilities:

- working memory capture for one run
- task memory persistence for retries and handoffs
- repository memory persistence for cross-task recall
- invalidation when knowledge becomes stale

### `plan-manager`

Treats planning as a first-class artifact, not a transient string.

Responsibilities:

- create and version `Execution Plan` artifacts
- attach plans to later stages
- trigger replanning when evidence invalidates the current plan
- compare actual implementation results against the accepted plan

### `llm-gateway`

Provides one normalized model interface over multiple providers.

Responsibilities:

- route requests to OpenAI or Anthropic adapters
- normalize tool calls, usage, stop reasons, and error classes
- support structured JSON output modes
- expose normalized streaming events

## ReAct execution contract

Within a single stage, the runtime follows this loop:

1. receive the stage goal, context packet, tool registry, memory recall set, and ReAct budget
2. ask the model to either request a tool or finish with a structured decision
3. validate the proposed tool call against the registry and policy engine
4. execute the tool and capture a structured observation
5. summarize the observation into working memory
6. continue until the stage reaches a valid terminal decision or the budget is exhausted

Guardrails:

- per-stage max steps
- per-tool timeout and retry rules
- explicit termination on approval or human-handoff requirements
- no hidden second workflow inside the stage

## Model gateway boundary

The runtime should treat the model layer as provider-agnostic.

Owned by `agent-runtime` and `react-runtime`:

- stage objective
- prompt assembly
- tool availability
- plan selection
- context composition

Owned by `llm-gateway`:

- provider-specific request encoding
- provider-specific response parsing
- tool-call normalization
- structured-output validation handoff
- usage and error normalization

Canonical model integration rules live in `docs/llm-gateway.md`.

## Tool-calling model

### Tool categories

#### Read tools

- `workspace.list`
- `workspace.readFile`
- `workspace.search`
- `artifact.fetch`
- `memory.search`
- `git.diff`

#### Local mutation tools

- `workspace.applyPatch`
- `workspace.writeFile`
- `command.exec`
- `git.checkoutBranch`

#### External or governed tools

- `github.pushBranch`
- `github.createPullRequest`
- `github.createComment`
- `control.requestApproval`
- `control.requestHumanHandoff`

### Tool definition shape

```json
{
  "name": "workspace.readFile",
  "description": "Read a file from the task workspace",
  "sideEffect": "read",
  "requiresApproval": false,
  "timeoutMs": 5000,
  "inputSchema": {
    "type": "object",
    "required": ["path"]
  }
}
```

### Tool result shape

```json
{
  "tool": "workspace.readFile",
  "status": "success",
  "artifactId": "artifact_123",
  "summary": "Loaded src/payments/retry.ts with retry guard logic",
  "metadata": {
    "bytes": 3210
  }
}
```

## Context window strategy

The `Context Manager` builds a `Context Packet` from six buckets:

1. system and stage instructions
2. task objective and acceptance criteria
3. repository profile and policy state
4. execution plan and relevant prior artifacts
5. repository evidence such as files, diffs, and test failures
6. memory recalls and current-run observations

Default ranking rules:

- prefer accepted plans over stale discussion
- prefer exact file hits over broad summaries
- prefer failed test evidence over generic logs
- prefer repository memory with recent provenance

Overflow handling:

- summarize large artifacts
- keep references and fetch detail lazily
- trim low-signal history first
- fail closed if required evidence cannot fit and cannot be summarized safely

## Memory architecture

### Working memory

- lifecycle: one agent run
- contents: tool observations, unresolved questions, local hypotheses
- persistence: summarized only

### Task memory

- lifecycle: one `Development Task`
- contents: execution plans, implementation results, test failures, review findings, approvals
- retrieval: always eligible for later stages of the same task

### Repository memory

- lifecycle: across tasks for one repository
- contents: validated setup quirks, architecture summaries, common failure signatures, known sensitive paths
- retrieval: metadata and semantic search

### Memory write filters

Persist only:

- facts tied to artifacts
- summaries that reduce future context cost
- repository knowledge likely to recur

Do not persist:

- speculative reasoning
- user secrets
- raw chain-of-thought

## Planning model

The planning module produces a versioned `Execution Plan` with:

- objective alignment
- affected files or modules
- change steps
- validation steps
- assumptions
- open risks
- optional agent recommendations

Replanning triggers:

- clarification changed the task boundary
- implementation found a contradictory code reality
- tests or review invalidated the current plan
- repository policy inserted a new mandatory agent

## Runtime observability

For each agent run, store:

- context snapshot id
- tool call sequence
- summarized observations
- final decision JSON
- memory reads and writes
- plan version read or written
- token usage and step counts

This gives you replayability without storing raw hidden reasoning.
