import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import assert from "node:assert/strict";

type ChildHandle = {
  name: string;
  process: ChildProcess;
};

type TaskDetailResponse = {
  task: {
    id: string;
    status: string;
  };
  stageRuns: Array<{ id: string; status: string; stageName: string }>;
  agentRuns: Array<{ id: string; modelProvider: string; modelName: string }>;
  toolInvocations: Array<{ id: string; toolName: string; status: string }>;
  contextSnapshots: Array<{ id: string; stageName: string }>;
  taskMemory: Array<{ id: string; summary: string }>;
  repositoryMemory: Array<{ id: string; summary: string }>;
  artifacts: Array<{ id: string; kind: string }>;
  approvals: Array<{ id: string; status: string }>;
  handoffs: Array<{ id: string; status: string }>;
  candidate: null | {
    publishStatus: string;
    pullRequestUrl: string | null;
    pullRequestState: string | null;
    latestCheckName: string | null;
    latestCheckStatus: string | null;
    latestCheckConclusion: string | null;
    pullRequestNumber: number | null;
    publishedAt: string | null;
  };
  events: Array<{ eventType: string }>;
};

function startNodeProcess(
  name: string,
  entrypoint: string,
  env: NodeJS.ProcessEnv,
): ChildHandle {
  const child = spawn("node", [entrypoint], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  child.stdout.on("data", (chunk) => {
    process.stdout.write(`[${name}] ${chunk}`);
  });
  child.stderr.on("data", (chunk) => {
    process.stderr.write(`[${name}] ${chunk}`);
  });

  return { name, process: child };
}

async function stopChild(handle: ChildHandle | undefined): Promise<void> {
  if (!handle || handle.process.killed || handle.process.exitCode !== null) {
    return;
  }

  handle.process.kill();
  await new Promise<void>((resolve) => {
    handle.process.once("exit", () => resolve());
    setTimeout(resolve, 1000);
  });
}

async function waitForHealth(baseUrl: string, timeoutMs: number): Promise<void> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) {
        return;
      }
    } catch {
      // Keep polling until timeout.
    }

    await sleep(500);
  }

  throw new Error(`Timed out waiting for health on ${baseUrl}`);
}

async function pollTask(
  baseUrl: string,
  taskId: string,
  predicate: (detail: TaskDetailResponse) => boolean,
  timeoutMs: number,
): Promise<TaskDetailResponse> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const detail = await fetchJson<TaskDetailResponse>(`${baseUrl}/tasks/${taskId}`);
    if (predicate(detail)) {
      return detail;
    }
    await sleep(1000);
  }

  throw new Error(`Timed out waiting for task ${taskId}`);
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`Request failed (${response.status}) for ${url}`);
  }
  return (await response.json()) as T;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const workspaceRoot = mkdtempSync(join(tmpdir(), "agent-platform-test-"));
  const validationSourcePath = join(workspaceRoot, "profile-validation-source");
  mkdirSync(validationSourcePath, { recursive: true });
  writeFileSync(join(validationSourcePath, "README.md"), "# Validation source\n", "utf8");
  const fixtureSourcePath = join(workspaceRoot, "profile-fixture-source");
  mkdirSync(join(fixtureSourcePath, ".github", "workflows"), { recursive: true });
  writeFileSync(
    join(fixtureSourcePath, "package.json"),
    JSON.stringify(
      {
        name: "integration-fixture",
        private: true,
        scripts: {
          lint: "node -e \"console.log('lint ok')\"",
          test: "node -e \"console.log('unit tests ok')\"",
          build: "node -e \"console.log('build ok')\"",
        },
      },
      null,
      2,
    ),
    "utf8",
  );
  writeFileSync(join(fixtureSourcePath, "README.md"), "# Fixture source\n", "utf8");
  const dbPath = join(workspaceRoot, "agent.db");
  const artifactRoot = join(workspaceRoot, "artifacts");
  const workspacesRoot = join(workspaceRoot, "workspaces");
  const apiPort = "3401";
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  let apiHandle: ChildHandle | undefined;
  let workerHandle: ChildHandle | undefined;

  try {
    apiHandle = startNodeProcess("api", "apps/api/dist/index.js", {
      API_PORT: apiPort,
      AGENT_DB_PATH: dbPath,
      AGENT_ARTIFACT_ROOT: artifactRoot,
    });
    workerHandle = startNodeProcess("worker", "apps/worker/dist/index.js", {
      AGENT_DB_PATH: dbPath,
      AGENT_ARTIFACT_ROOT: artifactRoot,
      AGENT_WORKSPACE_ROOT: workspacesRoot,
      WORKER_POLL_INTERVAL_MS: "1000",
    });

    await waitForHealth(baseUrl, 15_000);

    const validation = await fetchJson<{
      ok: boolean;
      checks: Array<{ name: string; ok: boolean }>;
    }>(`${baseUrl}/repository-profiles/validate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        id: "integration-validate",
        provider: "github",
        owner: "acme",
        repo: "storefront",
        defaultBranch: "main",
        packageManager: "pnpm",
        installCommand: "pnpm install --frozen-lockfile",
        lintCommand: "pnpm lint",
        testCommand: "pnpm test",
        buildCommand: "pnpm build",
        requiredChecks: ["lint", "unit-tests"],
        approvalPolicy: {
          autoApproveLocalWrites: true,
          requireApprovalForPush: true,
          requireApprovalForPullRequest: true,
          requireApprovalForWorkflowChanges: true,
        },
        toolPolicy: {
          allowReadTools: true,
          allowLocalWriteTools: true,
          allowCommandExec: true,
          requireApprovalForGithubWrite: true,
        },
        contextPolicy: {
          maxInputTokens: 24000,
          maxFilesPerStage: 24,
          summarizeLargeDiffs: true,
        },
        memoryPolicy: {
          enableRepositoryMemory: true,
          allowCrossTaskRecall: true,
        },
        reactBudget: {
          defaultMaxSteps: 8,
          implementationMaxSteps: 14,
        },
        optionalAgents: [],
        protectedPaths: [],
        llmPolicy: {
          clarification: { provider: "openai", model: "gpt-4.1-mini" },
          research: { provider: "openai", model: "gpt-4.1-mini" },
          planning: { provider: "openai", model: "gpt-4.1" },
          implementation: { provider: "openai", model: "gpt-4.1" },
          testing: { provider: "openai", model: "gpt-4.1-mini" },
          review: { provider: "anthropic", model: "claude-sonnet-4-20250514" },
          pr: { provider: "openai", model: "gpt-4.1-mini" },
        },
        sourcePath: validationSourcePath,
      }),
    });
    assert.equal(validation.ok, true);
    assert(validation.checks.some((check) => check.name === "workspace-bootstrap" && check.ok));

    const fixtureProfile = await fetchJson<{ id: string }>(`${baseUrl}/repository-profiles`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        id: "integration-fixture",
        provider: "github",
        owner: "acme",
        repo: "fixture",
        defaultBranch: "main",
        packageManager: "pnpm",
        installCommand: 'node -e "console.log(\'install ok\')"',
        lintCommand: 'node -e "console.log(\'lint ok\')"',
        testCommand: 'node -e "console.log(\'unit tests ok\')"',
        buildCommand: 'node -e "console.log(\'build ok\')"',
        requiredChecks: ["lint", "unit-tests", "build"],
        approvalPolicy: {
          autoApproveLocalWrites: true,
          requireApprovalForPush: true,
          requireApprovalForPullRequest: true,
          requireApprovalForWorkflowChanges: true,
        },
        toolPolicy: {
          allowReadTools: true,
          allowLocalWriteTools: true,
          allowCommandExec: true,
          requireApprovalForGithubWrite: true,
        },
        contextPolicy: {
          maxInputTokens: 24000,
          maxFilesPerStage: 24,
          summarizeLargeDiffs: true,
        },
        memoryPolicy: {
          enableRepositoryMemory: true,
          allowCrossTaskRecall: true,
        },
        reactBudget: {
          defaultMaxSteps: 8,
          implementationMaxSteps: 14,
        },
        optionalAgents: ["documentation"],
        protectedPaths: [".github/workflows/**"],
        llmPolicy: {
          clarification: { provider: "openai", model: "gpt-4.1-mini" },
          research: { provider: "openai", model: "gpt-4.1-mini" },
          planning: { provider: "openai", model: "gpt-4.1" },
          implementation: { provider: "openai", model: "gpt-4.1" },
          testing: { provider: "openai", model: "gpt-4.1-mini" },
          review: { provider: "anthropic", model: "claude-sonnet-4-20250514" },
          pr: { provider: "openai", model: "gpt-4.1-mini" },
        },
        sourcePath: fixtureSourcePath,
      }),
    });
    assert.equal(fixtureProfile.id, "integration-fixture");

    const createdTask = await fetchJson<{ id: string; status: string }>(`${baseUrl}/tasks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "Integration verify worker flow",
        objective:
          "Verify that the worker executes the pipeline, produces artifacts, waits for approval, then completes after approval.",
        acceptanceCriteria: [
          "Task reaches awaiting-approval",
          "Artifacts are produced by tool execution",
          "Task completes after approval",
        ],
        repositoryProfileId: "demo-storefront",
        targetBranch: "main",
        riskNotes: [],
        queueOnCreate: true,
      }),
    });

    assert.equal(createdTask.status, "queued");

    const awaitingApproval = await pollTask(
      baseUrl,
      createdTask.id,
      (detail) => detail.task.status === "awaiting-approval",
      30_000,
    );

    assert.equal(awaitingApproval.stageRuns.length, 8);
    assert(
      awaitingApproval.stageRuns.some((stageRun) => stageRun.stageName === "documentation"),
      "expected the documentation optional agent stage to run",
    );
    assert(awaitingApproval.agentRuns.length > 0);
    assert(awaitingApproval.toolInvocations.length > 0);
    assert(awaitingApproval.contextSnapshots.length > 0);
    assert(awaitingApproval.taskMemory.length > 0);
    assert(awaitingApproval.repositoryMemory.length > 0);
    const artifactKinds = new Set(awaitingApproval.artifacts.map((artifact) => artifact.kind));
    assert(artifactKinds.has("stage-clarification"));
    assert(artifactKinds.has("stage-documentation"));
    assert(artifactKinds.has("workspace-write-diff"));
    assert(artifactKinds.has("command-stdout"));
    assert(artifactKinds.has("git-diff"));
    assert.equal(awaitingApproval.approvals.length, 1);

    const approval = awaitingApproval.approvals[0];
    assert(approval, "expected one approval request");

    await fetchJson(`${baseUrl}/approvals/${approval.id}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        approved: true,
        approvedBy: "integration-test",
      }),
    });

    const completed = await pollTask(
      baseUrl,
      createdTask.id,
      (detail) => detail.task.status === "completed",
      20_000,
    );

    assert.equal(completed.task.status, "completed");
    assert(completed.candidate, "expected a PR candidate");
    assert.equal(completed.candidate.publishStatus, "mock-published");
    assert(completed.candidate.pullRequestUrl);
    assert(completed.candidate.publishedAt);
    assert(completed.repositoryMemory.length > 0);
    assert(
      completed.repositoryMemory.some((record) =>
        record.summary.includes("Architecture note:"),
      ),
      "expected reusable repository memory from research-stage evidence",
    );

    await fetchJson(`${baseUrl}/github/webhooks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-github-event": "pull_request",
      },
      body: JSON.stringify({
        action: "opened",
        pull_request: {
          number: 42,
          html_url: "https://github.com/acme/storefront/pull/42",
          state: "open",
          merged: false,
          draft: false,
          head: {
            ref: completed.candidate.branchName,
          },
        },
      }),
    });

    await fetchJson(`${baseUrl}/github/webhooks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-github-event": "check_run",
      },
      body: JSON.stringify({
        action: "completed",
        check_run: {
          name: "unit-tests",
          status: "completed",
          conclusion: "success",
          html_url: "https://github.com/acme/storefront/actions/runs/1",
          head_branch: completed.candidate.branchName,
        },
      }),
    });

    const afterWebhook = await fetchJson<TaskDetailResponse>(
      `${baseUrl}/tasks/${createdTask.id}`,
    );
    assert.equal(afterWebhook.candidate?.pullRequestNumber, 42);
    assert.equal(afterWebhook.candidate?.pullRequestState, "open");
    assert.equal(afterWebhook.candidate?.latestCheckName, "unit-tests");
    assert.equal(afterWebhook.candidate?.latestCheckConclusion, "success");
    assert(
      afterWebhook.events.some((event) => event.eventType === "github.pull_request.opened"),
    );
    assert(
      afterWebhook.events.some((event) => event.eventType === "github.check_run.completed"),
    );

    const firstArtifact = completed.artifacts[0];
    assert(firstArtifact, "expected at least one artifact");

    const artifactContent = await fetchJson<{ content: string }>(
      `${baseUrl}/artifacts/${firstArtifact.id}/content`,
    );
    assert(artifactContent.content.length > 0);
    const artifactDownloadResponse = await fetch(
      `${baseUrl}/artifacts/${firstArtifact.id}/download`,
    );
    assert.equal(artifactDownloadResponse.ok, true);
    const downloadedText = await artifactDownloadResponse.text();
    assert.equal(downloadedText.length > 0, true);

    const handoffTask = await fetchJson<{ id: string; status: string }>(
      `${baseUrl}/tasks`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "Integration verify handoff lifecycle",
          objective:
            "HANDOFF_TEST Ensure the worker pauses for human clarification and resumes after the response.",
          acceptanceCriteria: [
            "Task reaches awaiting-human",
            "Handoff can be resolved",
            "Task completes after retrying from the handoff",
          ],
          repositoryProfileId: "demo-storefront",
          targetBranch: "main",
          riskNotes: [],
          queueOnCreate: true,
        }),
      },
    );
    assert.equal(handoffTask.status, "queued");

    const awaitingHuman = await pollTask(
      baseUrl,
      handoffTask.id,
      (detail) => detail.task.status === "awaiting-human",
      20_000,
    );
    assert(awaitingHuman.handoffs.length > 0);
    const handoff = awaitingHuman.handoffs[0];
    assert(handoff, "expected a handoff request");

    await fetchJson(`${baseUrl}/handoffs/${handoff.id}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        resolved: true,
        respondedBy: "integration-test",
        response: "Confirmed. Continue the task.",
      }),
    });

    const handoffResumed = await pollTask(
      baseUrl,
      handoffTask.id,
      (detail) =>
        detail.task.status === "awaiting-approval" ||
        detail.task.status === "completed",
      25_000,
    );
    assert(
      ["awaiting-approval", "completed"].includes(handoffResumed.task.status),
    );

    const reviewHandoffTask = await fetchJson<{ id: string; status: string }>(
      `${baseUrl}/tasks`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "Integration verify review-stage handoff lifecycle",
          objective:
            "REVIEW_HANDOFF_TEST Ensure a review-stage handoff resumes from the current stage rather than restarting the whole pipeline.",
          acceptanceCriteria: [
            "Task reaches awaiting-human during review",
            "Handoff can be resolved",
            "Task resumes from review and reaches awaiting-approval or completed",
          ],
          repositoryProfileId: "demo-storefront",
          targetBranch: "main",
          riskNotes: [],
          queueOnCreate: true,
        }),
      },
    );
    assert.equal(reviewHandoffTask.status, "queued");

    const reviewAwaitingHuman = await pollTask(
      baseUrl,
      reviewHandoffTask.id,
      (detail) => detail.task.status === "awaiting-human",
      20_000,
    );
    assert(reviewAwaitingHuman.handoffs.length > 0);
    const reviewHandoff = reviewAwaitingHuman.handoffs[0];
    assert(reviewHandoff, "expected a review-stage handoff request");
    assert.equal(reviewAwaitingHuman.stageRuns.length, 6);

    await fetchJson(`${baseUrl}/handoffs/${reviewHandoff.id}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        resolved: true,
        respondedBy: "integration-test",
        response: "Approved after review-stage handoff.",
      }),
    });

    const reviewHandoffResumed = await pollTask(
      baseUrl,
      reviewHandoffTask.id,
      (detail) =>
        detail.task.status === "awaiting-approval" ||
        detail.task.status === "completed",
      25_000,
    );
    assert(
      ["awaiting-approval", "completed"].includes(
        reviewHandoffResumed.task.status,
      ),
    );
    assert.equal(reviewHandoffResumed.stageRuns.length, 9);

    const protectedPathTask = await fetchJson<{ id: string; status: string }>(
      `${baseUrl}/tasks`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "Integration verify protected path approval gate",
          objective:
            "PROTECTED_PATH_TEST Ensure protected workspace paths pause for approval and resume from implementation after approval.",
          acceptanceCriteria: [
            "Implementation pauses before changing protected paths",
            "Approval resumes the task from implementation",
            "The task later reaches awaiting-approval or completed",
          ],
          repositoryProfileId: "demo-storefront",
          targetBranch: "main",
          riskNotes: [],
          queueOnCreate: true,
        }),
      },
    );
    assert.equal(protectedPathTask.status, "queued");

    const protectedAwaitingApproval = await pollTask(
      baseUrl,
      protectedPathTask.id,
      (detail) =>
        detail.task.status === "awaiting-approval" &&
        detail.approvals.some(
          (approval) => approval.actionType === "protected-path-write",
        ),
      25_000,
    );
    assert.equal(
      protectedAwaitingApproval.stageRuns.filter(
        (stageRun) => stageRun.stageName === "implementation",
      ).length,
      1,
    );
    assert.equal(protectedAwaitingApproval.candidate, null);
    const protectedApproval = protectedAwaitingApproval.approvals.find(
      (approval) => approval.actionType === "protected-path-write",
    );
    assert(protectedApproval, "expected a protected-path approval request");

    await fetchJson(`${baseUrl}/approvals/${protectedApproval.id}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        approved: true,
        approvedBy: "integration-test",
      }),
    });

    const protectedResumed = await pollTask(
      baseUrl,
      protectedPathTask.id,
      (detail) =>
        detail.stageRuns.filter(
          (stageRun) => stageRun.stageName === "implementation",
        ).length >= 2 &&
        (detail.task.status === "awaiting-approval" ||
          detail.task.status === "completed"),
      30_000,
    );
    assert(
      ["awaiting-approval", "completed"].includes(protectedResumed.task.status),
    );
    assert.equal(
      protectedResumed.stageRuns.filter(
        (stageRun) => stageRun.stageName === "implementation",
      ).length,
      2,
    );
    assert.equal(protectedResumed.stageRuns.length, 9);
    assert(
      protectedResumed.events.some(
        (event) => event.eventType === "stage.interrupted",
      ),
      "expected a stage interruption event for protected-path approval",
    );
    assert(
      protectedResumed.events.some(
        (event) => event.eventType === "task.approval.requeued",
      ),
      "expected the task to requeue after protected-path approval",
    );

    const fixtureValidationTask = await fetchJson<{ id: string; status: string }>(
      `${baseUrl}/tasks`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "Integration verify profile-driven testing commands",
          objective:
            "PROFILES_TEST Ensure the testing stage executes repository profile commands instead of using a mock check list.",
          acceptanceCriteria: [
            "Testing runs install, lint, unit-tests, and build commands",
            "Testing artifacts capture the command outputs",
            "The task reaches awaiting-approval or completed",
          ],
          repositoryProfileId: fixtureProfile.id,
          targetBranch: "main",
          riskNotes: [],
          queueOnCreate: true,
        }),
      },
    );
    assert.equal(fixtureValidationTask.status, "queued");

    const fixtureValidationAwaitingApproval = await pollTask(
      baseUrl,
      fixtureValidationTask.id,
      (detail) =>
        detail.task.status === "awaiting-approval" ||
        detail.task.status === "completed",
      30_000,
    );
    assert(
      ["awaiting-approval", "completed"].includes(
        fixtureValidationAwaitingApproval.task.status,
      ),
    );
    assert.equal(
      fixtureValidationAwaitingApproval.stageRuns.filter(
        (stageRun) => stageRun.stageName === "testing",
      ).length,
      1,
    );
    const fixtureValidationTestingArtifact = fixtureValidationAwaitingApproval.artifacts.find(
      (artifact) => artifact.kind === "stage-testing",
    );
    assert(fixtureValidationTestingArtifact, "expected a testing artifact");
    const fixtureValidationTestingContent = await fetchJson<{ content: string }>(
      `${baseUrl}/artifacts/${fixtureValidationTestingArtifact.id}/content`,
    );
    const fixtureValidationDecision = JSON.parse(
      fixtureValidationTestingContent.content,
    ) as {
      result?: string;
      checks?: Array<{ name: string; status: string }>;
      failedChecks?: string[];
    };
    assert.equal(fixtureValidationDecision.result, "pass");
    assert.deepEqual(
      fixtureValidationDecision.checks?.map((check) => check.name),
      ["install", "lint", "unit-tests", "build"],
    );
    assert.equal(
      fixtureValidationAwaitingApproval.toolInvocations.filter(
        (invocation) => invocation.toolName === "command.exec",
      ).length,
      4,
    );
    assert(
      fixtureValidationAwaitingApproval.repositoryMemory.some((record) =>
        record.summary.includes("Validation commands observed:"),
      ),
      "expected repository memory to store testing validation evidence",
    );

    const commandRiskTask = await fetchJson<{ id: string; status: string }>(
      `${baseUrl}/tasks`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "Integration verify high-risk command approval gate",
          objective:
            "COMMAND_RISK_TEST Ensure high-risk command.exec requests pause for approval and resume after approval.",
          acceptanceCriteria: [
            "High-risk commands require approval before execution",
            "Approval resumes the task from the interrupted stage",
            "The task later reaches awaiting-approval or completed",
          ],
          repositoryProfileId: fixtureProfile.id,
          targetBranch: "main",
          riskNotes: [],
          queueOnCreate: true,
        }),
      },
    );
    assert.equal(commandRiskTask.status, "queued");

    const commandRiskAwaitingApproval = await pollTask(
      baseUrl,
      commandRiskTask.id,
      (detail) =>
        detail.task.status === "awaiting-approval" &&
        detail.approvals.some((approval) => approval.actionType === "command.exec"),
      25_000,
    );
    const commandRiskApproval = commandRiskAwaitingApproval.approvals.find(
      (approval) => approval.actionType === "command.exec",
    );
    assert(commandRiskApproval, "expected a command.exec approval request");
    assert(
      commandRiskAwaitingApproval.events.some(
        (event) => event.eventType === "stage.interrupted",
      ),
      "expected implementation to interrupt for a high-risk command",
    );

    await fetchJson(`${baseUrl}/approvals/${commandRiskApproval.id}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        approved: true,
        approvedBy: "integration-test",
      }),
    });

    const commandRiskResumed = await pollTask(
      baseUrl,
      commandRiskTask.id,
      (detail) =>
        detail.stageRuns.filter(
          (stageRun) => stageRun.stageName === "implementation",
        ).length >= 2 &&
        (detail.task.status === "awaiting-approval" ||
          detail.task.status === "completed"),
      30_000,
    );
    assert(
      ["awaiting-approval", "completed"].includes(commandRiskResumed.task.status),
    );
    assert.equal(
      commandRiskResumed.stageRuns.filter(
        (stageRun) => stageRun.stageName === "implementation",
      ).length,
      2,
    );
    assert(
      commandRiskResumed.events.some(
        (event) => event.eventType === "task.approval.requeued",
      ),
      "expected the task to requeue after approving the high-risk command",
    );

    const reworkTask = await fetchJson<{ id: string; status: string }>(
      `${baseUrl}/tasks`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "Integration verify testing rework orchestration",
          objective:
            "TEST_REWORK_TEST Ensure a failing testing stage reroutes the task back to implementation and then resumes the pipeline.",
          acceptanceCriteria: [
            "Testing can fail and send the task back to implementation",
            "The task resumes testing after implementation rework",
            "The task reaches awaiting-approval or completed after rerouting",
          ],
          repositoryProfileId: "demo-storefront",
          targetBranch: "main",
          riskNotes: [],
          queueOnCreate: true,
        }),
      },
    );
    assert.equal(reworkTask.status, "queued");

    const reworked = await pollTask(
      baseUrl,
      reworkTask.id,
      (detail) =>
        detail.task.status === "awaiting-approval" ||
        detail.task.status === "completed",
      30_000,
    );
    assert(
      ["awaiting-approval", "completed"].includes(reworked.task.status),
    );
    assert.equal(
      reworked.stageRuns.filter((stageRun) => stageRun.stageName === "implementation").length,
      2,
    );
    assert.equal(
      reworked.stageRuns.filter((stageRun) => stageRun.stageName === "testing").length,
      2,
    );
    assert.equal(reworked.stageRuns.length, 10);
    assert(
      reworked.events.some((event) => event.eventType === "task.rerouted"),
      "expected a reroute event after testing failure",
    );

    const cancellableTask = await fetchJson<{ id: string; status: string }>(
      `${baseUrl}/tasks`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "Integration verify cancel and retry",
          objective:
            "Verify cancel and retry control-plane actions on a draft task.",
          acceptanceCriteria: [
            "Task can be cancelled from draft",
            "Task can be retried after cancellation",
          ],
          repositoryProfileId: "demo-storefront",
          targetBranch: "main",
          riskNotes: [],
          queueOnCreate: false,
        }),
      },
    );
    assert.equal(cancellableTask.status, "draft");

    const cancelledTask = await fetchJson<{ status: string }>(
      `${baseUrl}/tasks/${cancellableTask.id}/cancel`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ cancelledBy: "integration-test" }),
      },
    );
    assert.equal(cancelledTask.status, "cancelled");

    const retriedTask = await fetchJson<{ status: string }>(
      `${baseUrl}/tasks/${cancellableTask.id}/retry`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ retriedBy: "integration-test" }),
      },
    );
    assert.equal(retriedTask.status, "queued");

    console.log(
      JSON.stringify(
        {
          taskId: createdTask.id,
          finalStatus: completed.task.status,
          stageRunCount: completed.stageRuns.length,
          agentRunCount: completed.agentRuns.length,
          toolInvocationCount: completed.toolInvocations.length,
          contextSnapshotCount: completed.contextSnapshots.length,
          taskMemoryCount: completed.taskMemory.length,
          repositoryMemoryCount: completed.repositoryMemory.length,
          artifactKinds: Array.from(artifactKinds).sort(),
          candidateStatus: completed.candidate.publishStatus,
          webhookPullRequestState: afterWebhook.candidate?.pullRequestState,
          webhookCheckConclusion: afterWebhook.candidate?.latestCheckConclusion,
          cancelRetryTaskId: cancellableTask.id,
          cancelRetryStatusAfterRetry: retriedTask.status,
          handoffTaskId: handoffTask.id,
          handoffFinalStatus: handoffResumed.task.status,
          reviewHandoffTaskId: reviewHandoffTask.id,
          reviewHandoffFinalStatus: reviewHandoffResumed.task.status,
          reviewHandoffStageRuns: reviewHandoffResumed.stageRuns.length,
          protectedPathTaskId: protectedPathTask.id,
          protectedPathFinalStatus: protectedResumed.task.status,
          protectedPathStageRuns: protectedResumed.stageRuns.length,
          fixtureValidationTaskId: fixtureValidationTask.id,
          fixtureValidationFinalStatus: fixtureValidationAwaitingApproval.task.status,
          fixtureValidationStageRuns: fixtureValidationAwaitingApproval.stageRuns.length,
          commandRiskTaskId: commandRiskTask.id,
          commandRiskFinalStatus: commandRiskResumed.task.status,
          commandRiskStageRuns: commandRiskResumed.stageRuns.length,
          reworkTaskId: reworkTask.id,
          reworkFinalStatus: reworked.task.status,
          reworkStageRuns: reworked.stageRuns.length,
          },
        null,
        2,
      ),
    );
  } finally {
    await stopChild(workerHandle);
    await stopChild(apiHandle);
    rmSync(workspaceRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
