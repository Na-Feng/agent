import { AgentRuntime } from "@agent/agent-runtime";
import { getAgentName } from "@agent/agents";
import type { StageName } from "@agent/contracts";
import { GithubAdapter } from "@agent/github-adapter";
import {
  buildExecutionPipeline,
  decideOrchestrationAction,
} from "@agent/orchestrator";
import { getPlatformStore } from "@agent/platform-store";
import {
  WorkspaceRunner,
  checkoutWorkspaceBranch,
  commitWorkspaceChanges,
  setWorkspaceRemoteUrl,
} from "@agent/workspace-runner";

const store = getPlatformStore();
const runtime = new AgentRuntime();
const workspaceRunner = new WorkspaceRunner();
const githubAdapter = new GithubAdapter();
const workerId = process.env.WORKER_ID || "worker-1";
const pollIntervalMs = Number(process.env.WORKER_POLL_INTERVAL_MS || 3000);

async function processTask(taskId: string): Promise<void> {
  const task = store.getTask(taskId);
  if (!task) {
    return;
  }

  const profile = store.getRepositoryProfile(task.repositoryProfileId);
  if (!profile) {
    store.completeTask(task.id, "failed");
    return;
  }

  const workspace = await workspaceRunner.prepareWorkspace(task, profile);
  let currentArtifacts = store.listArtifacts(task.id);
  const latestPlan = store.listExecutionPlans(task.id).at(-1);
  let currentStage = task.currentStage ?? buildExecutionPipeline(profile, latestPlan)[0];

  try {
    while (currentStage) {
      const result = await runStage(
        task.id,
        currentStage,
        workspace.rootDir,
        currentArtifacts,
      );
      const latestTask = store.getTask(task.id);
      if (!latestTask) {
        break;
      }
      if (["awaiting-approval", "awaiting-human", "blocked", "failed", "cancelled", "completed"].includes(latestTask.status)) {
        break;
      }

      const latestProfile = store.getRepositoryProfile(latestTask.repositoryProfileId);
      if (!latestProfile) {
        store.completeTask(task.id, "failed");
        break;
      }

      currentArtifacts = store.listArtifacts(task.id);
      const currentPlan = store.listExecutionPlans(task.id).at(-1);
      const pipeline = buildExecutionPipeline(latestProfile, currentPlan);
      const action = decideOrchestrationAction({
        stage: currentStage,
        decision: result.decision,
        pipeline,
      });

      if (action.type === "reroute") {
        store.appendTaskEvent(task.id, "task.rerouted", "worker", workerId, {
          fromStage: currentStage,
          toStage: action.nextStage,
          reason: action.reason,
        });
        store.updateTask({
          ...latestTask,
          currentStage: action.nextStage,
          updatedAt: new Date().toISOString(),
        });
        store.retryTask(task.id, "orchestrator");
        break;
      }

      if (action.type === "request-human") {
        store.createHandoffRequest({
          developmentTaskId: task.id,
          handoffType: action.handoffType,
          reason: action.reason,
          questions: action.questions,
          requestedByAgent: "Orchestrator Agent",
        });
        store.updateTask({
          ...latestTask,
          currentStage: action.resumeStage,
          status: "awaiting-human",
          updatedAt: new Date().toISOString(),
        });
        store.appendTaskEvent(task.id, "task.orchestrator.awaiting-human", "worker", workerId, {
          resumeStage: action.resumeStage,
          handoffType: action.handoffType,
        });
        break;
      }

      currentStage = action.nextStage;
    }
  } catch (error) {
    store.appendTaskEvent(task.id, "task.failed", "worker", workerId, {
      message: error instanceof Error ? error.message : String(error),
    });
    store.completeTask(task.id, "failed");
  }
}

async function runStage(
  taskId: string,
  stage: StageName,
  workspaceRoot: string,
  priorArtifacts: ReturnType<typeof store.listArtifacts>,
): Promise<Awaited<ReturnType<AgentRuntime["executeStage"]>>> {
  const task = store.getTask(taskId);
  if (!task) {
    throw new Error(`Missing task ${taskId}.`);
  }

  const profile = store.getRepositoryProfile(task.repositoryProfileId);
  if (!profile) {
    throw new Error(`Missing repository profile for task ${taskId}.`);
  }

  store.setTaskStage(taskId, stage);
  const run = store.createStageRun(taskId, stage, getAgentName(stage), priorArtifacts.map((artifact) => artifact.id));
  const result = await runtime.executeStage({
    stageRunId: run.id,
    task,
    profile,
    stage,
    workspaceRoot,
    priorArtifacts,
  });

  const pausedForApproval = result.decision.pausedForApproval === true;
  const stageStatus = pausedForApproval ? "blocked" : "completed";
  store.completeStageRun(run.id, stageStatus, result.summary, result.artifactIds);
  store.appendTaskEvent(
    taskId,
    pausedForApproval ? "stage.interrupted" : "stage.completed",
    "agent",
    getAgentName(stage),
    {
      stage,
      summary: result.summary,
      reason: pausedForApproval ? "approval-required" : undefined,
    },
  );

  if (stage === "pr") {
    const decision = result.decision as {
      branchName: string;
      prTitle: string;
      prBody: string;
      requiresPushApproval: boolean;
    };
    const diffArtifactId = result.artifactIds.at(-1) ?? "";
    store.savePullRequestCandidate({
      developmentTaskId: taskId,
      branchName: decision.branchName,
      prTitle: decision.prTitle,
      prBody: decision.prBody,
      riskSummary: result.summary,
      testSummary: "See task artifacts and stage runs for test evidence.",
      diffArtifactId,
      publishStatus: "draft",
      pullRequestNumber: null,
      pullRequestUrl: null,
      pullRequestState: null,
      latestCheckName: null,
      latestCheckStatus: null,
      latestCheckConclusion: null,
      lastWebhookEventAt: null,
      publishedAt: null,
    });

    if (decision.requiresPushApproval) {
      store.createApprovalRequest({
        developmentTaskId: taskId,
        actionType: "github.pushBranch",
        reason: "PR stage marked branch push as approval-gated.",
        requestedByAgent: "PR Agent",
        impactedPaths: [],
      });

      const latestTask = store.getTask(taskId);
      if (latestTask) {
        store.updateTask({
          ...latestTask,
          status: "awaiting-approval",
          updatedAt: new Date().toISOString(),
        });
      }
    }
  }

  return result;
}

async function processResolvedApprovals(): Promise<void> {
  const awaitingApprovalTasks = store
    .listTasks()
    .filter((task) => task.status === "awaiting-approval");

  for (const task of awaitingApprovalTasks) {
    const approvals = store.listApprovalRequests(task.id);
    const pendingApprovals = approvals.filter(
      (approval) => approval.status === "pending",
    );

    if (approvals.some((approval) => approval.status === "rejected")) {
      store.appendTaskEvent(task.id, "task.approval.rejected", "worker", workerId, {});
      store.completeTask(task.id, "blocked");
      return;
    }

    if (
      pendingApprovals.length === 0 &&
      approvals.some(
        (approval) =>
          approval.status === "approved" &&
          approval.actionType === "github.pushBranch",
      )
    ) {
      await publishApprovedTask(task.id);
      return;
    }

    if (
      pendingApprovals.length === 0 &&
      approvals.some((approval) => approval.status === "approved")
    ) {
      store.retryTask(task.id, "worker");
      store.appendTaskEvent(task.id, "task.approval.requeued", "worker", workerId, {});
      return;
    }
  }
}

async function processResolvedHandoffs(): Promise<void> {
  const awaitingHumanTasks = store
    .listTasks()
    .filter((task) => task.status === "awaiting-human");

  for (const task of awaitingHumanTasks) {
    const handoffs = store.listHandoffRequests(task.id);

    if (handoffs.some((handoff) => handoff.status === "declined")) {
      store.appendTaskEvent(task.id, "task.handoff.declined", "worker", workerId, {});
      store.completeTask(task.id, "blocked");
      return;
    }

    if (handoffs.some((handoff) => handoff.status === "resolved")) {
      store.retryTask(task.id, "worker");
      store.appendTaskEvent(task.id, "task.handoff.requeued", "worker", workerId, {});
      return;
    }
  }
}

async function publishApprovedTask(taskId: string): Promise<void> {
  const task = store.getTask(taskId);
  if (!task) {
    return;
  }

  const profile = store.getRepositoryProfile(task.repositoryProfileId);
  const candidate = store.getPullRequestCandidate(taskId);
  if (!profile || !candidate) {
    store.completeTask(taskId, "failed");
    return;
  }

  const workspaceRoot = workspaceRunner.getWorkspacePath(taskId);

  await checkoutWorkspaceBranch(workspaceRoot, candidate.branchName, "HEAD");
  const commitResult = await commitWorkspaceChanges(
    workspaceRoot,
    `Agent task ${task.id}: ${task.title}`,
  );

  let remoteRef = `refs/heads/${candidate.branchName}`;
  let publishStatus: "published" | "mock-published" = githubAdapter.isConfigured()
    ? "published"
    : "mock-published";

  if (githubAdapter.isConfigured()) {
    const authenticatedRemote = githubAdapter.getAuthenticatedRepositoryUrl(
      profile.owner,
      profile.repo,
    );

    if (authenticatedRemote) {
      await setWorkspaceRemoteUrl(workspaceRoot, authenticatedRemote);
    }

    const pushResult = await githubAdapter.pushBranch({
      owner: profile.owner,
      repo: profile.repo,
      branchName: candidate.branchName,
      cwd: workspaceRoot,
    }).catch((error) => {
      store.appendTaskEvent(task.id, "task.publish.failed", "worker", workerId, {
        reason: error instanceof Error ? error.message : String(error),
      });
      return null;
    });

    if (!pushResult) {
      store.appendTaskEvent(task.id, "task.publish.failed", "worker", workerId, {
        reason: "git push failed",
      });
      store.completeTask(task.id, "failed");
      return;
    }

    remoteRef = pushResult.remoteRef;
  }

  const pr = await githubAdapter.createPullRequest({
    owner: profile.owner,
    repo: profile.repo,
    base: task.targetBranch,
    head: candidate.branchName,
    title: candidate.prTitle,
    body: candidate.prBody,
  });

  store.updatePullRequestCandidate({
    ...candidate,
    publishStatus,
    pullRequestNumber: pr.pullRequestNumber || null,
    pullRequestUrl: pr.url,
    publishedAt: new Date().toISOString(),
  });

  store.appendTaskEvent(task.id, "task.published", "worker", workerId, {
    remoteRef,
    pullRequestUrl: pr.url,
    pullRequestNumber: pr.pullRequestNumber,
    committed: commitResult.committed,
    headSha: commitResult.headSha,
  });
  store.completeTask(task.id, "completed");
}

async function poll(): Promise<void> {
  await processResolvedApprovals();
  await processResolvedHandoffs();

  const claimedTask = store.claimQueuedTask(workerId);
  if (claimedTask) {
    await processTask(claimedTask.id);
  }
}

setInterval(() => {
  poll().catch((error) => {
    console.error("[worker] poll failed", error);
  });
}, pollIntervalMs);

console.log(`[worker] started as ${workerId} with poll interval ${pollIntervalMs}ms`);
await poll();
