# Tool Catalog

This document is the canonical registry design for function/tool calling in the code development agent platform. Every tool has a stable name, side-effect class, allowlist, schema contract, approval posture, and retry policy.

## Design goals

- keep all model-requested actions behind typed contracts
- separate read tools from mutating or externally governed tools
- make repository policy and agent allowlists enforceable
- capture enough structure for audit, replay, and runtime validation

## Side-effect classes

| Class | Meaning | Typical approval posture |
| --- | --- | --- |
| `read` | Reads workspace, Git, artifact, or memory state | No approval |
| `local-write` | Modifies files inside the task workspace | Auto or policy-controlled |
| `local-exec` | Executes local commands inside the workspace | Auto or policy-controlled |
| `git-state` | Changes local Git branch or index state | Auto or policy-controlled |
| `external-write` | Writes to GitHub or another external system | Approval-gated by default |
| `control-plane` | Requests approvals or human intervention | Never bypasses state rules |

## Retry classes

| Policy | Meaning |
| --- | --- |
| `none` | Do not auto-retry |
| `transient-once` | Retry once on transient runtime failure |
| `bounded-three` | Retry up to 3 times for transient failures |
| `manual-only` | Requires explicit orchestrator or human re-dispatch |

## Tool matrix

| Tool | Class | Allowed agents | Default enabled | Approval | Retry |
| --- | --- | --- | --- | --- | --- |
| `workspace.list` | `read` | Research, Planning, Implementation, Test, Review, Security, Performance, Documentation | Yes | No | `transient-once` |
| `workspace.readFile` | `read` | Research, Planning, Implementation, Test, Review, Security, Performance, Documentation | Yes | No | `transient-once` |
| `workspace.search` | `read` | Research, Planning, Implementation, Test, Review, Security, Performance, Documentation | Yes | No | `transient-once` |
| `git.diff` | `read` | Research, Planning, Implementation, Test, Review, PR, Security, Performance, Documentation | Yes | No | `transient-once` |
| `artifact.fetch` | `read` | Orchestrator, Planning, Implementation, Test, Review, PR, Security, Performance, Documentation | Yes | No | `transient-once` |
| `memory.search` | `read` | Orchestrator, Clarification, Research, Planning, Implementation, Test, Review, PR, Security, Performance, Documentation | Yes | No | `transient-once` |
| `workspace.applyPatch` | `local-write` | Implementation, Documentation | Yes | Policy-controlled | `none` |
| `workspace.writeFile` | `local-write` | Implementation, Documentation | Yes | Policy-controlled | `none` |
| `command.exec` | `local-exec` | Research, Implementation, Test, Security, Performance, Documentation | Yes | Policy-controlled | `bounded-three` |
| `git.checkoutBranch` | `git-state` | Implementation | Yes | Policy-controlled | `transient-once` |
| `github.pushBranch` | `external-write` | PR | Yes | Yes by default | `transient-once` |
| `github.createPullRequest` | `external-write` | PR | Yes | Yes by default | `none` |
| `github.createComment` | `external-write` | Orchestrator, PR | Yes | Yes by default | `transient-once` |
| `control.requestApproval` | `control-plane` | Orchestrator, Implementation, PR, Security, Performance, Documentation | Yes | No | `none` |
| `control.requestHumanHandoff` | `control-plane` | Orchestrator, Clarification, Research, Planning, Implementation, Test, Review, PR, Security, Performance, Documentation | Yes | No | `none` |

## Shared tool result contract

Every tool returns a normalized observation envelope:

```json
{
  "tool": "workspace.readFile",
  "status": "success",
  "artifactId": "artifact_123",
  "summary": "Loaded src/payments/retry.ts",
  "metadata": {},
  "retryable": false
}
```

Rules:

- large outputs must be stored as artifacts and summarized in `summary`
- the runtime may redact secrets before artifact persistence
- `retryable` is computed by runtime classification, not the model

## Read tools

### `workspace.list`

- Purpose: enumerate files or directories under the task workspace
- Notes: should support truncation and pagination metadata for large trees

Input shape:

```json
{
  "path": "src",
  "recursive": true,
  "maxEntries": 200,
  "glob": "**/*.ts"
}
```

Result shape:

```json
{
  "entries": [
    {
      "path": "src/payments/retry.ts",
      "kind": "file",
      "bytes": 3210
    }
  ],
  "truncated": false
}
```

### `workspace.readFile`

- Purpose: read one file from the task workspace
- Notes: large files should be chunked or summarized by the runtime

Input shape:

```json
{
  "path": "src/payments/retry.ts",
  "startLine": 1,
  "endLine": 120
}
```

Result shape:

```json
{
  "path": "src/payments/retry.ts",
  "content": "export function retryGuard() { ... }",
  "startLine": 1,
  "endLine": 120,
  "truncated": false
}
```

### `workspace.search`

- Purpose: search code or text inside the task workspace
- Notes: intended for symbol discovery, string search, and pattern lookup

Input shape:

```json
{
  "query": "retryGuard",
  "path": "src",
  "mode": "text",
  "maxMatches": 50
}
```

Result shape:

```json
{
  "matches": [
    {
      "path": "src/payments/retry.ts",
      "line": 17,
      "snippet": "const retryGuard = ..."
    }
  ],
  "truncated": false
}
```

### `git.diff`

- Purpose: inspect Git differences in the task workspace
- Notes: supports staged, unstaged, branch-to-branch, or file-scoped diffs

Input shape:

```json
{
  "baseRef": "origin/main",
  "headRef": "HEAD",
  "paths": [
    "src/payments/retry.ts"
  ],
  "unifiedLines": 3
}
```

Result shape:

```json
{
  "diffText": "diff --git a/src/payments/retry.ts ...",
  "filesChanged": 1,
  "insertions": 12,
  "deletions": 4,
  "truncated": false
}
```

### `artifact.fetch`

- Purpose: retrieve prior stage artifacts such as logs, reports, diffs, or summaries
- Notes: used heavily by Planning, Review, and PR stages

Input shape:

```json
{
  "artifactId": "artifact_test_log_1"
}
```

Result shape:

```json
{
  "artifactId": "artifact_test_log_1",
  "kind": "test-log",
  "contentType": "text/plain",
  "content": "PASS retry.test.ts",
  "truncated": false
}
```

### `memory.search`

- Purpose: retrieve task or repository memory records relevant to the current stage
- Notes: returns summaries plus provenance, not raw hidden reasoning

Input shape:

```json
{
  "scope": "repository",
  "query": "payment retries idempotency",
  "maxResults": 5
}
```

Result shape:

```json
{
  "records": [
    {
      "memoryRecordId": "mem_123",
      "summary": "Payment retries rely on idempotency keys",
      "sourceArtifactId": "artifact_88",
      "freshnessRef": "commit:abc123"
    }
  ]
}
```

## Local mutation tools

### `workspace.applyPatch`

- Purpose: apply structured edits to one or more files
- Notes: preferred over whole-file rewrite for narrow code changes

Input shape:

```json
{
  "patch": "*** Begin Patch\n*** Update File: src/payments/retry.ts\n@@\n- old\n+ new\n*** End Patch"
}
```

Result shape:

```json
{
  "filesChanged": [
    "src/payments/retry.ts"
  ],
  "diffArtifactId": "artifact_diff_1"
}
```

### `workspace.writeFile`

- Purpose: create or overwrite a workspace file
- Notes: should be used only when patch-style editing is not practical

Input shape:

```json
{
  "path": "docs/notes.md",
  "content": "# Notes",
  "mode": "overwrite"
}
```

Result shape:

```json
{
  "path": "docs/notes.md",
  "bytesWritten": 7,
  "diffArtifactId": "artifact_diff_2"
}
```

### `command.exec`

- Purpose: execute a local command inside the task workspace
- Notes: runtime classifies the command by policy. Read-only commands may be allowed more broadly than mutating commands.

Input shape:

```json
{
  "command": "pnpm test retry.test.ts",
  "cwd": ".",
  "timeoutMs": 120000,
  "expectedSideEffect": "read"
}
```

Result shape:

```json
{
  "exitCode": 0,
  "stdoutArtifactId": "artifact_stdout_1",
  "stderrArtifactId": "artifact_stderr_1",
  "durationMs": 4820
}
```

### `git.checkoutBranch`

- Purpose: create or switch to the task branch locally
- Notes: branch naming policy should be deterministic and repository-safe

Input shape:

```json
{
  "branchName": "agent/task-123-fix-checkout-retry-loop",
  "create": true,
  "fromRef": "origin/main"
}
```

Result shape:

```json
{
  "branchName": "agent/task-123-fix-checkout-retry-loop",
  "headSha": "abc123"
}
```

## External and governed tools

### `github.pushBranch`

- Purpose: push the local task branch to GitHub
- Notes: approval-gated by default

Input shape:

```json
{
  "branchName": "agent/task-123-fix-checkout-retry-loop",
  "force": false
}
```

Result shape:

```json
{
  "branchName": "agent/task-123-fix-checkout-retry-loop",
  "remoteRef": "refs/heads/agent/task-123-fix-checkout-retry-loop",
  "headSha": "abc123"
}
```

### `github.createPullRequest`

- Purpose: create the real GitHub pull request from a prepared candidate
- Notes: approval-gated by default and normally only used by the PR Agent

Input shape:

```json
{
  "owner": "acme",
  "repo": "storefront",
  "base": "main",
  "head": "agent/task-123-fix-checkout-retry-loop",
  "title": "Fix duplicate checkout retries after transient payment timeouts",
  "body": "## Summary\n..."
}
```

Result shape:

```json
{
  "pullRequestNumber": 427,
  "url": "https://github.com/acme/storefront/pull/427"
}
```

### `github.createComment`

- Purpose: create a GitHub comment on a pull request or issue
- Notes: replaces earlier ambiguous names like `github.comment` or `github.commentOnIssue`

Input shape:

```json
{
  "owner": "acme",
  "repo": "storefront",
  "targetType": "pull_request",
  "targetNumber": 427,
  "body": "Agent review completed. Awaiting approval."
}
```

Result shape:

```json
{
  "commentId": 9912,
  "url": "https://github.com/acme/storefront/pull/427#issuecomment-9912"
}
```

### `control.requestApproval`

- Purpose: open an `Approval Gate` request in the control plane
- Notes: tool does not grant approval; it only creates the request

Input shape:

```json
{
  "actionType": "github.pushBranch",
  "reason": "Branch push is approval-gated for this repository profile",
  "impactedPaths": [
    "src/payments/retry.ts"
  ]
}
```

Result shape:

```json
{
  "approvalRequestId": "approval_123",
  "status": "pending"
}
```

### `control.requestHumanHandoff`

- Purpose: pause the task and request human input or intervention
- Notes: used for ambiguity, repeated failures, or policy exceptions

Input shape:

```json
{
  "handoffType": "clarification",
  "reason": "Refund behavior during timeout retry is unspecified",
  "questions": [
    "Should the retry path preserve the original refund behavior?"
  ]
}
```

Result shape:

```json
{
  "handoffId": "handoff_321",
  "status": "awaiting-human"
}
```

## Policy rules

- agent allowlists are enforced before execution
- repository profiles may disable tools entirely or tighten approval posture
- `command.exec` may be downgraded to read-only or denied for specific agents
- external-write tools are denied unless repository credentials and approval state are valid
- control-plane tools can change task state only through server-side validation

## Naming conventions

- use `workspace.*` for workspace file-system actions
- use `git.*` for local repository state inspection or mutation
- use `github.*` for remote GitHub actions
- use `artifact.*` for persisted execution evidence
- use `memory.*` for memory recall only
- use `control.*` for platform state transitions
