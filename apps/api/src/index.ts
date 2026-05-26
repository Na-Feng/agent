import Fastify from "fastify";
import cors from "@fastify/cors";
import {
  type CreateRepositoryProfileInput,
  type DevelopmentTaskInput,
  createRepositoryProfileInputSchema,
  developmentTaskInputSchema,
} from "@agent/contracts";
import { getArtifactStore } from "@agent/artifact-store";
import { getPlatformStore } from "@agent/platform-store";
import {
  createDemoRepositoryProfile,
  normalizeRepositoryProfile,
} from "@agent/repository-profiles";
import { WorkspaceRunner } from "@agent/workspace-runner";

const app = Fastify({
  logger: true,
});

const store = getPlatformStore();
const artifactStore = getArtifactStore();
const validationWorkspaceRunner = new WorkspaceRunner(
  process.env.AGENT_VALIDATION_WORKSPACE_ROOT || ".data/validation-workspaces",
);

function seedDefaults(): void {
  if (store.listRepositoryProfiles().length === 0) {
    store.upsertRepositoryProfile(createDemoRepositoryProfile());
  }
}

await app.register(cors, {
  origin: true,
});

seedDefaults();

app.get("/health", async () => ({
  ok: true,
  service: "api",
  time: new Date().toISOString(),
}));

app.get("/repository-profiles", async () => ({
  items: store.listRepositoryProfiles(),
}));

app.get("/repository-profiles/:profileId", async (request, reply) => {
  const profileId = (request.params as { profileId: string }).profileId;
  const profile = store.getRepositoryProfile(profileId);

  if (!profile) {
    reply.code(404);
    return { message: "Repository profile not found." };
  }

  return profile;
});

app.post("/repository-profiles", async (request, reply) => {
  const input = createRepositoryProfileInputSchema.parse(request.body);
  const profile = store.upsertRepositoryProfile(normalizeRepositoryProfile(input));
  reply.code(201);
  return profile;
});

app.post("/repository-profiles/validate", async (request) => {
  const input = createRepositoryProfileInputSchema.parse(request.body);
  const profile = normalizeRepositoryProfile(input);
  return validationWorkspaceRunner.validateProfile(profile);
});

app.put("/repository-profiles/:profileId", async (request, reply) => {
  const profileId = (request.params as { profileId: string }).profileId;
  const existing = store.getRepositoryProfile(profileId);

  if (!existing) {
    reply.code(404);
    return { message: "Repository profile not found." };
  }

  const input = createRepositoryProfileInputSchema.parse({
    ...(request.body as Partial<CreateRepositoryProfileInput>),
    id: profileId,
  });
  const profile = store.upsertRepositoryProfile(normalizeRepositoryProfile(input));
  return profile;
});

app.get("/tasks", async () => {
  const tasks = store.listTasks().map((task) => ({
    ...task,
    latestPlan: store.listExecutionPlans(task.id).at(-1) ?? null,
    approvalCount: store
      .listApprovalRequests(task.id)
      .filter((approval) => approval.status === "pending").length,
    latestCandidate: store.getPullRequestCandidate(task.id) ?? null,
  }));

  return { items: tasks };
});

app.get("/tasks/:taskId", async (request, reply) => {
  const taskId = (request.params as { taskId: string }).taskId;
  const task = store.getTask(taskId);

  if (!task) {
    reply.code(404);
    return { message: "Task not found." };
  }

  return {
    task,
    eventVersion: store.getLatestEventSequence(taskId),
    stageRuns: store.listStageRuns(taskId),
    agentRuns: store.listAgentRunsForTask(taskId),
    toolInvocations: store.listToolInvocationsForTask(taskId),
    contextSnapshots: store.listContextSnapshotsForTask(taskId),
    artifacts: store.listArtifacts(taskId),
    plans: store.listExecutionPlans(taskId),
    taskMemory: store.listTaskMemoryRecords(taskId),
    repositoryMemory: store.listRepositoryMemoryRecords(task.repositoryProfileId),
    approvals: store.listApprovalRequests(taskId),
    handoffs: store.listHandoffRequests(taskId),
    candidate: store.getPullRequestCandidate(taskId) ?? null,
    events: store.listTaskEvents(taskId),
  };
});

app.get("/artifacts/:artifactId/content", async (request, reply) => {
  const artifactId = (request.params as { artifactId: string }).artifactId;
  const artifact = store.getArtifact(artifactId);

  if (!artifact) {
    reply.code(404);
    return { message: "Artifact not found." };
  }

  const content = artifactStore.readText(artifact);
  return {
    artifact,
    content,
  };
});

app.get("/artifacts/:artifactId/download", async (request, reply) => {
  const artifactId = (request.params as { artifactId: string }).artifactId;
  const artifact = store.getArtifact(artifactId);

  if (!artifact) {
    reply.code(404);
    return { message: "Artifact not found." };
  }

  const content = artifactStore.readText(artifact);
  const fileName = artifact.storageKey.split(/[\\/]/).at(-1) ?? `${artifact.id}.txt`;

  reply.header("Content-Type", artifact.contentType);
  reply.header(
    "Content-Disposition",
    `attachment; filename="${fileName.replace(/"/g, "")}"`,
  );
  return reply.send(content);
});

app.post("/tasks", async (request, reply) => {
  const body = (request.body ?? {}) as DevelopmentTaskInput & {
    queueOnCreate?: boolean;
  };
  const input = developmentTaskInputSchema.parse(body);
  const profile = store.getRepositoryProfile(input.repositoryProfileId);

  if (!profile) {
    reply.code(400);
    return { message: "Unknown repository profile." };
  }

  const task = store.createTask(input, profile);
  const queuedTask = body.queueOnCreate === false ? task : store.submitTask(task.id) ?? task;

  reply.code(201);
  return queuedTask;
});

app.post("/tasks/:taskId/submit", async (request, reply) => {
  const taskId = (request.params as { taskId: string }).taskId;
  const task = store.submitTask(taskId);

  if (!task) {
    reply.code(404);
    return { message: "Task not found." };
  }

  return task;
});

app.post("/tasks/:taskId/cancel", async (request, reply) => {
  const taskId = (request.params as { taskId: string }).taskId;
  const body = (request.body ?? {}) as { cancelledBy?: string };
  const task = store.cancelTask(taskId, body.cancelledBy ?? "operator");

  if (!task) {
    reply.code(404);
    return { message: "Task not found." };
  }

  return task;
});

app.post("/tasks/:taskId/retry", async (request, reply) => {
  const taskId = (request.params as { taskId: string }).taskId;
  const body = (request.body ?? {}) as { retriedBy?: string };
  const task = store.retryTask(taskId, body.retriedBy ?? "operator");

  if (!task) {
    reply.code(404);
    return { message: "Task not found." };
  }

  return task;
});

app.get("/approvals", async () => ({
  items: store.listApprovalRequests().filter((approval) => approval.status === "pending"),
}));

app.get("/handoffs", async () => ({
  items: store.listHandoffRequests().filter((handoff) => handoff.status === "pending"),
}));

app.post("/approvals/:approvalId/resolve", async (request, reply) => {
  const approvalId = (request.params as { approvalId: string }).approvalId;
  const body = (request.body ?? {}) as { approved: boolean; approvedBy?: string };
  const approval = store.resolveApprovalRequest(
    approvalId,
    Boolean(body.approved),
    body.approvedBy ?? "operator",
  );

  if (!approval) {
    reply.code(404);
    return { message: "Approval not found." };
  }

  return approval;
});

app.post("/handoffs/:handoffId/resolve", async (request, reply) => {
  const handoffId = (request.params as { handoffId: string }).handoffId;
  const body = (request.body ?? {}) as {
    resolved: boolean;
    respondedBy?: string;
    response?: string;
  };
  const handoff = store.resolveHandoffRequest(
    handoffId,
    Boolean(body.resolved),
    body.respondedBy ?? "operator",
    body.response ?? "",
  );

  if (!handoff) {
    reply.code(404);
    return { message: "Handoff not found." };
  }

  return handoff;
});

app.post("/github/webhooks", async (request) => {
  const eventName = String(request.headers["x-github-event"] ?? "");
  const payload = (request.body ?? {}) as Record<string, unknown>;

  if (!eventName) {
    return { ok: false, message: "Missing x-github-event header." };
  }

  if (eventName === "pull_request") {
    const pullRequest = payload.pull_request as
      | {
          number?: number;
          html_url?: string;
          state?: string;
          merged?: boolean;
          draft?: boolean;
          head?: { ref?: string };
        }
      | undefined;
    const action = String(payload.action ?? "unknown");
    const branchName = pullRequest?.head?.ref;
    const candidate =
      (typeof pullRequest?.number === "number"
        ? store.getPullRequestCandidateByNumber(pullRequest.number)
        : undefined) ??
      (branchName ? store.getPullRequestCandidateByBranchName(branchName) : undefined);

    if (!candidate) {
      return { ok: true, ignored: true };
    }

    const task = store.getTask(candidate.developmentTaskId);
    if (!task) {
      return { ok: true, ignored: true };
    }

    store.updatePullRequestCandidate({
      ...candidate,
      pullRequestNumber: pullRequest?.number ?? candidate.pullRequestNumber,
      pullRequestUrl: pullRequest?.html_url ?? candidate.pullRequestUrl,
      pullRequestState: pullRequest?.merged
        ? "merged"
        : pullRequest?.draft
          ? "draft"
          : pullRequest?.state ?? candidate.pullRequestState,
      lastWebhookEventAt: new Date().toISOString(),
    });

    store.appendTaskEvent(task.id, `github.pull_request.${action}`, "system", "github-webhook", {
      pullRequestNumber: pullRequest?.number ?? null,
      branchName: branchName ?? null,
      state: pullRequest?.state ?? null,
      merged: pullRequest?.merged ?? false,
      draft: pullRequest?.draft ?? false,
    });

    return { ok: true };
  }

  if (eventName === "check_run") {
    const checkRun = payload.check_run as
      | {
          name?: string;
          status?: string;
          conclusion?: string | null;
          html_url?: string;
          head_branch?: string;
        }
      | undefined;
    const action = String(payload.action ?? "unknown");
    const branchName = checkRun?.head_branch;
    const candidate = branchName
      ? store.getPullRequestCandidateByBranchName(branchName)
      : undefined;

    if (!candidate) {
      return { ok: true, ignored: true };
    }

    const task = store.getTask(candidate.developmentTaskId);
    if (!task) {
      return { ok: true, ignored: true };
    }

    store.updatePullRequestCandidate({
      ...candidate,
      latestCheckName: checkRun?.name ?? candidate.latestCheckName,
      latestCheckStatus: checkRun?.status ?? candidate.latestCheckStatus,
      latestCheckConclusion:
        checkRun?.conclusion ?? candidate.latestCheckConclusion,
      lastWebhookEventAt: new Date().toISOString(),
    });

    store.appendTaskEvent(task.id, `github.check_run.${action}`, "system", "github-webhook", {
      branchName: branchName ?? null,
      name: checkRun?.name ?? null,
      status: checkRun?.status ?? null,
      conclusion: checkRun?.conclusion ?? null,
      url: checkRun?.html_url ?? null,
    });

    return { ok: true };
  }

  return { ok: true, ignored: true };
});

app.get("/events/stream", async (request, reply) => {
  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  const sendSnapshot = () => {
    const payload = JSON.stringify({
      eventVersion: store.getLatestEventSequence(),
      tasks: store.listTasks(),
      approvals: store.listApprovalRequests().filter((approval) => approval.status === "pending"),
    });
    reply.raw.write(`event: snapshot\n`);
    reply.raw.write(`data: ${payload}\n\n`);
  };

  sendSnapshot();
  const interval = setInterval(sendSnapshot, 3000);

  request.raw.on("close", () => {
    clearInterval(interval);
  });

  return reply;
});

app.get("/events/version", async () => ({
  eventVersion: store.getLatestEventSequence(),
}));

const port = Number(process.env.API_PORT || 3001);
await app.listen({
  port,
  host: "0.0.0.0",
});
