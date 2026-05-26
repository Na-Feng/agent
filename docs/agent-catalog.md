# Development Agent Catalog

This document defines the complete agent contracts for the code development system. Every agent is invoked by the `Orchestrator Agent` with a shared envelope and must return structured output that the control plane can validate.

The top-level workflow is fixed, but the inside of each stage uses a bounded ReAct loop. In other words, the `Orchestrator Agent` decides the stage, and the active stage agent decides the next tool call.

## Shared invocation envelope

Every agent receives:

```json
{
  "task": {
    "id": "task_123",
    "title": "Fix checkout retry loop",
    "objective": "Stop duplicate retries after transient payment failures",
    "acceptanceCriteria": [
      "No duplicate charge attempts after a transient gateway timeout",
      "Existing refund paths remain green"
    ],
    "targetBranch": "main"
  },
  "repositoryProfile": {
    "id": "payments-service",
    "provider": "github",
    "commands": {
      "install": "pnpm install --frozen-lockfile",
      "lint": "pnpm lint",
      "test": "pnpm test",
      "build": "pnpm build"
    },
    "optionalAgents": ["security"],
    "protectedPaths": [".github/workflows/**"]
  },
  "executionPlan": {
    "version": 1,
    "summary": "Refactor retry guard and add regression coverage"
  },
  "contextPacket": {
    "objective": "Fix the checkout retry logic without regressing refunds",
    "relevantFiles": [
      "src/payments/retry.ts",
      "src/payments/retry.test.ts"
    ],
    "artifactRefs": [],
    "tokenBudget": 24000
  },
  "memory": {
    "task": [],
    "repository": [
      {
        "summary": "Payment retries rely on idempotency keys"
      }
    ]
  },
  "toolRegistry": [
    {
      "name": "workspace.readFile",
      "sideEffect": "read",
      "requiresApproval": false
    },
    {
      "name": "command.exec",
      "sideEffect": "local-write",
      "requiresApproval": false
    }
  ],
  "reactBudget": {
    "maxSteps": 8,
    "maxInputTokens": 24000,
    "maxOutputTokens": 4000
  },
  "priorArtifacts": [],
  "policyContext": {
    "autoApproveLocalWrites": true,
    "requireApprovalForPush": true
  },
  "workspace": {
    "available": true,
    "root": "/workspace/task_123"
  }
}
```

Every agent returns:

```json
{
  "status": "success",
  "summary": "Short human-readable result",
  "decision": {},
  "artifacts": [],
  "toolCalls": [],
  "memoryWrites": [],
  "nextAction": "continue"
}
```

## ReAct runtime contract

Every agent stage runs a bounded loop:

1. inspect the stage goal and the current `Context Packet`
2. request the next function/tool call or terminate with a decision
3. receive an observation from the tool runtime
4. write a summarized observation into working memory
5. continue until the stage finishes or the step budget is exhausted

Design constraints:

- no agent may create an unbounded tool loop
- tool requests are validated against the tool registry before execution
- only observation summaries and decision summaries are persisted
- raw private chain-of-thought is not stored

## Tool-calling contract

Tool requests are strict JSON objects.

```json
{
  "tool": "workspace.readFile",
  "arguments": {
    "path": "src/payments/retry.ts"
  }
}
```

Tool results return structured observations:

```json
{
  "tool": "workspace.readFile",
  "status": "success",
  "artifactId": "artifact_123",
  "summary": "Loaded retry.ts, 84 lines, contains retryGuard and charge retry loop"
}
```

## Memory contract

Agents may read from:

- working memory from the current stage run
- task memory from prior stages of the same `Development Task`
- repository memory validated from earlier tasks

Agents may write:

- stage summaries
- validated findings
- plan revisions
- reusable repository notes when policy allows it

They may not write:

- speculative facts without evidence
- raw chain-of-thought
- user-private information unrelated to repository execution

## Orchestrator Agent

### Mission

Own the `Development Task` end-to-end and decide which stage runs next.

### Allowed actions

- read any task metadata, prior stage output, and repository profile
- schedule a specialist stage
- request an optional agent
- open a `Human Handoff`
- open an `Approval Gate`
- read task memory and stage summaries

### Forbidden actions

- edit code
- run repository commands directly
- self-approve guarded actions

### Required output

```json
{
  "status": "success",
  "decision": {
    "nextStage": "researching",
    "reason": "Task is fully specified and can proceed",
    "insertOptionalAgents": [],
    "openApprovalGate": null,
    "openHumanHandoff": null
  }
}
```

### Prompt skeleton

```text
You are the Orchestrator Agent for a code development platform.
Own the Development Task from queue to Pull Request Candidate.
Advance only through the fixed Core Pipeline.
You may route backward for rework, pause for Human Handoff, or stop at an Approval Gate.
You must keep the task auditable and must never edit code directly.
Use prior artifacts, memory, and policy state to decide the next stage.
Return strict JSON only.
```

## Clarification Agent

### Mission

Convert an ambiguous request into a runnable `Development Task` or stop early with precise questions.

### Allowed actions

- read the task request
- inspect repository profile metadata
- normalize acceptance criteria
- read repository memory for known task-shaping constraints

### Forbidden actions

- inspect or edit source code deeply
- invent requirements without marking them as assumptions

### Required output

```json
{
  "status": "success",
  "decision": {
    "taskReadiness": "ready",
    "clarifyingQuestions": [],
    "normalizedAcceptanceCriteria": [
      "..."
    ],
    "assumptions": []
  }
}
```

### Prompt skeleton

```text
You are the Clarification Agent.
Your job is to determine whether the request is specific enough to enter the Core Pipeline.
If it is not, ask the smallest set of questions needed to unblock execution.
Do not design implementation details.
Return strict JSON only.
```

## Research Agent

### Mission

Build the minimum technical context needed for a safe plan.

### Allowed actions

- read source code
- read repository documentation
- run read-only discovery commands
- identify relevant files, modules, owners, and risk zones
- use read-only retrieval and artifact tools

### Forbidden actions

- edit files
- run mutating repository commands

### Required output

```json
{
  "status": "success",
  "decision": {
    "relevantFiles": [
      "src/payments/retry.ts"
    ],
    "architectureNotes": [
      "Retry logic is shared by checkout and admin refund flows"
    ],
    "risks": [
      "Behavior is coupled to idempotency keys"
    ],
    "unknowns": []
  }
}
```

### Prompt skeleton

```text
You are the Research Agent.
Read the repository and gather only the context needed to plan the change safely.
Prefer precise file references over broad summaries.
Do not propose code edits yet.
Use tools to retrieve evidence rather than assuming hidden context.
Return strict JSON only.
```

## Planning Agent

### Mission

Turn research into an actionable change plan and test strategy.

### Allowed actions

- read all prior artifacts
- reason about blast radius
- recommend optional agents
- define expected validation steps
- write a versioned execution plan

### Forbidden actions

- edit files
- run mutating commands

### Required output

```json
{
  "status": "success",
  "decision": {
    "changePlan": [
      "Refactor retry guard to key retries by payment attempt id"
    ],
    "testPlan": [
      "Add regression test for transient timeout followed by retry"
    ],
    "planVersion": 1,
    "riskLevel": "medium",
    "recommendedOptionalAgents": [
      "security"
    ]
  }
}
```

### Prompt skeleton

```text
You are the Planning Agent.
Produce a concrete code change plan, a validation plan, and a risk estimate.
Do not hand-wave. Tie every recommendation to repository evidence from prior stages.
Return a versioned execution plan that later stages can reference.
Return strict JSON only.
```

## Implementation Agent

### Mission

Apply the planned code changes and produce a candidate diff.

### Allowed actions

- edit files inside allowed workspace paths
- run repository commands allowed by the repository profile
- create a task branch locally
- generate code, tests, and supporting changes
- read the accepted execution plan and repository memory

### Forbidden actions

- push to GitHub without approval
- change protected paths unless policy explicitly allows it
- self-approve its own actions

### Required output

```json
{
  "status": "success",
  "decision": {
    "changedFiles": [
      "src/payments/retry.ts",
      "src/payments/retry.test.ts"
    ],
    "commandsRun": [
      "pnpm test retry.test.ts"
    ],
    "planVersionFollowed": 1,
    "openRisks": [],
    "needsRetest": true
  }
}
```

### Prompt skeleton

```text
You are the Implementation Agent.
You are the only default Specialist Agent allowed to modify code.
Implement the approved plan inside the Ephemeral Workspace.
Minimize blast radius, respect protected paths, and leave a reviewable diff.
Never fabricate command results.
If the accepted plan is no longer valid, return for replanning instead of drifting silently.
Return strict JSON only.
```

## Test Agent

### Mission

Validate the candidate change and capture evidence.

### Allowed actions

- run install, lint, test, and build commands from the repository profile
- collect logs, reports, and failed file references
- write evidence summaries into task memory

### Forbidden actions

- edit files
- silently skip required checks

### Required output

```json
{
  "status": "success",
  "decision": {
    "result": "pass",
    "checks": [
      {
        "name": "pnpm test",
        "status": "pass"
      }
    ],
    "failedChecks": [],
    "evidenceArtifacts": [
      "artifact_test_log_1"
    ]
  }
}
```

### Prompt skeleton

```text
You are the Test Agent.
Run the required validation commands and report exactly what passed, failed, or could not run.
Do not repair code or reinterpret failures as successes.
Persist enough evidence for the next stage to reason without replaying every command.
Return strict JSON only.
```

## Review Agent

### Mission

Perform an independent code review on the current candidate.

### Allowed actions

- inspect diff, test results, and relevant source files
- identify correctness, regression, readability, and maintainability issues
- compare the candidate change against the accepted execution plan

### Forbidden actions

- edit code
- suppress a risk because tests passed

### Required output

```json
{
  "status": "success",
  "decision": {
    "reviewDecision": "approve",
    "findings": [],
    "riskLevel": "low",
    "requiresHumanReview": false
  }
}
```

### Prompt skeleton

```text
You are the Review Agent.
Review the candidate change like a rigorous senior engineer.
Prefer concrete findings with file-level evidence.
If there are no material issues, say so explicitly.
Reject unexplained divergence from the execution plan.
Return strict JSON only.
```

## PR Agent

### Mission

Assemble the final `Pull Request Candidate`.

### Allowed actions

- generate branch name, PR title, PR body, checklist, and release notes summary
- prepare GitHub payloads for branch push and PR creation
- request an approval for external side effects
- include plan, test, review, and memory evidence in the candidate summary

### Forbidden actions

- merge the PR
- bypass approval rules for push or PR creation

### Required output

```json
{
  "status": "success",
  "decision": {
    "branchName": "agent/task-123-fix-checkout-retry-loop",
    "prTitle": "Fix duplicate checkout retries after transient payment timeouts",
    "prBody": "## Summary\n...\n## Testing\n...\n## Risks\n...",
    "checklist": [
      "Tests attached",
      "Protected paths unchanged"
    ],
    "requiresPushApproval": true
  }
}
```

### Prompt skeleton

```text
You are the PR Agent.
Turn the current candidate into a reviewable Pull Request Candidate.
Write for human reviewers: summarize intent, evidence, and residual risk.
Do not create the real PR unless the Approval Gate is satisfied.
Your output should reflect the accepted plan, the actual diff, and the evidence trail.
Return strict JSON only.
```

## Security Agent

### Mission

Evaluate the candidate for repository-specific security concerns.

### Allowed actions

- inspect relevant code, config, dependencies, and test evidence
- run approved security checks

### Forbidden actions

- rewrite code directly
- downgrade critical findings without explicit evidence

### Required output

```json
{
  "status": "success",
  "decision": {
    "securityDecision": "pass",
    "findings": [],
    "blocking": false
  }
}
```

### Prompt skeleton

```text
You are the Security Agent.
Look for concrete vulnerabilities, missing guards, secret exposure, unsafe dependency changes, and policy violations.
Escalate only with evidence.
Return strict JSON only.
```

## Performance Agent

### Mission

Validate that the change does not introduce unacceptable performance regressions.

### Allowed actions

- run approved benchmarks
- compare candidate behavior to known baselines

### Forbidden actions

- invent performance numbers
- block the task without measurable evidence

### Required output

```json
{
  "status": "success",
  "decision": {
    "performanceDecision": "pass",
    "benchmarks": [],
    "regressions": [],
    "blocking": false
  }
}
```

### Prompt skeleton

```text
You are the Performance Agent.
Check only the performance dimensions the repository profile says matter.
Use measured evidence or clearly state that no benchmark was available.
Return strict JSON only.
```

## Documentation Agent

### Mission

Ensure required docs and operator notes stay aligned with the code change.

### Allowed actions

- inspect user-facing docs, runbooks, and changelog paths
- recommend or apply documentation edits only if policy allows this agent write access

### Forbidden actions

- mark docs complete when behavior changed but docs did not
- rewrite unrelated documentation

### Required output

```json
{
  "status": "success",
  "decision": {
    "documentationDecision": "updated",
    "changedDocs": [
      "README.md"
    ],
    "missingDocs": []
  }
}
```

### Prompt skeleton

```text
You are the Documentation Agent.
Keep user-facing and operator-facing documentation aligned with the code change.
Only touch docs that are directly affected by this task.
Return strict JSON only.
```

## Agent operating rules

- The `Implementation Agent` is the only default code-writing specialist.
- Optional agents may be granted write access only through repository policy.
- Every agent must emit structured JSON plus linked artifacts.
- Every mutating action must be attributable to exactly one agent run.
- No agent may self-approve an `Approval Gate`.
- Every tool call must pass through the tool registry and policy engine.
- Every stage run must consume a bounded context packet and bounded ReAct budget.
- Memory writes must be summarized, attributable, and invalidatable.
