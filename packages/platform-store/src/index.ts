import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import {
  type AgentRun,
  type ApprovalRequest,
  type Artifact,
  type ContextSnapshotRecord,
  type DevelopmentTask,
  type DevelopmentTaskInput,
  type ExecutionPlan,
  type HandoffRequest,
  type MemoryRecord,
  type PullRequestCandidate,
  type RepositoryProfile,
  type StageName,
  type TaskEvent,
  type TaskStageRun,
  type ToolInvocation,
  createId,
  developmentTaskSchema,
  nowIso,
  repositoryProfileSchema,
  stageToStatus,
  taskStageRunSchema,
} from "@agent/contracts";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
type DatabaseSyncType = import("node:sqlite").DatabaseSync;

function ensureParentDir(filePath: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || value.length === 0) {
    return fallback;
  }

  return JSON.parse(value) as T;
}

export type CreateArtifactInput = Omit<Artifact, "id" | "createdAt">;
export type CreateAgentRunInput = Omit<AgentRun, "id" | "createdAt">;
export type CreateApprovalInput = Omit<
  ApprovalRequest,
  "id" | "status" | "approvedBy" | "approvedAt" | "createdAt"
>;
export type CreateHandoffInput = Omit<
  HandoffRequest,
  "id" | "status" | "response" | "respondedBy" | "respondedAt" | "createdAt"
>;
export type CreateContextSnapshotInput = Omit<
  ContextSnapshotRecord,
  "id" | "createdAt"
>;
export type CreatePullRequestCandidateInput = Omit<
  PullRequestCandidate,
  "id" | "createdAt"
>;
export type CreateToolInvocationInput = Omit<
  ToolInvocation,
  "id" | "createdAt"
>;

export class PlatformStore {
  private readonly db: DatabaseSyncType;

  constructor(dbPath = ".data/agent.db") {
    ensureParentDir(dbPath);
    this.db = new DatabaseSync(dbPath);
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS repository_profiles (
        id TEXT PRIMARY KEY,
        profile_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS development_tasks (
        id TEXT PRIMARY KEY,
        task_json TEXT NOT NULL,
        status TEXT NOT NULL,
        current_stage TEXT,
        updated_at TEXT NOT NULL,
        locked_by TEXT,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS task_stage_runs (
        id TEXT PRIMARY KEY,
        development_task_id TEXT NOT NULL,
        stage_name TEXT NOT NULL,
        attempt_number INTEGER NOT NULL,
        stage_run_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        development_task_id TEXT NOT NULL,
        artifact_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS execution_plans (
        id TEXT PRIMARY KEY,
        development_task_id TEXT NOT NULL,
        plan_version INTEGER NOT NULL,
        plan_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memory_records (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        repository_profile_id TEXT,
        development_task_id TEXT,
        memory_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        task_stage_run_id TEXT NOT NULL,
        agent_run_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tool_invocations (
        id TEXT PRIMARY KEY,
        agent_run_id TEXT NOT NULL,
        tool_invocation_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS context_snapshots (
        id TEXT PRIMARY KEY,
        agent_run_id TEXT NOT NULL,
        context_snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS approval_requests (
        id TEXT PRIMARY KEY,
        development_task_id TEXT NOT NULL,
        status TEXT NOT NULL,
        approval_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS handoff_requests (
        id TEXT PRIMARY KEY,
        development_task_id TEXT NOT NULL,
        status TEXT NOT NULL,
        handoff_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pull_request_candidates (
        id TEXT PRIMARY KEY,
        development_task_id TEXT NOT NULL,
        candidate_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL,
        development_task_id TEXT NOT NULL,
        event_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  upsertRepositoryProfile(profile: RepositoryProfile): RepositoryProfile {
    const normalized = repositoryProfileSchema.parse({
      ...profile,
      updatedAt: profile.updatedAt ?? nowIso(),
    });
    const stmt = this.db.prepare(`
      INSERT INTO repository_profiles (id, profile_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        profile_json = excluded.profile_json,
        updated_at = excluded.updated_at
    `);

    stmt.run(normalized.id, JSON.stringify(normalized), normalized.updatedAt ?? nowIso());
    return normalized;
  }

  listRepositoryProfiles(): RepositoryProfile[] {
    const rows = this.db
      .prepare(`SELECT profile_json FROM repository_profiles ORDER BY updated_at DESC`)
      .all() as Array<{ profile_json: string }>;

    return rows.map((row) => repositoryProfileSchema.parse(JSON.parse(row.profile_json)));
  }

  getRepositoryProfile(id: string): RepositoryProfile | undefined {
    const row = this.db
      .prepare(`SELECT profile_json FROM repository_profiles WHERE id = ?`)
      .get(id) as { profile_json: string } | undefined;

    return row ? repositoryProfileSchema.parse(JSON.parse(row.profile_json)) : undefined;
  }

  createTask(input: DevelopmentTaskInput, profile: RepositoryProfile): DevelopmentTask {
    const timestamp = nowIso();
    const task = developmentTaskSchema.parse({
      id: createId("task"),
      title: input.title,
      objective: input.objective,
      acceptanceCriteria: input.acceptanceCriteria,
      repositoryProfileId: input.repositoryProfileId,
      repositoryProfileSnapshot: profile,
      targetBranch: input.targetBranch,
      riskNotes: input.riskNotes,
      status: "draft",
      priority: "medium",
      createdBy: "user",
      createdAt: timestamp,
      updatedAt: timestamp,
      completedAt: null,
    });

    this.db
      .prepare(`
        INSERT INTO development_tasks
          (id, task_json, status, current_stage, updated_at, locked_by, completed_at)
        VALUES (?, ?, ?, ?, ?, NULL, NULL)
      `)
      .run(task.id, JSON.stringify(task), task.status, null, task.updatedAt);

    this.appendTaskEvent(task.id, "task.created", "user", "user", {
      title: task.title,
      repositoryProfileId: task.repositoryProfileId,
    });

    return task;
  }

  submitTask(taskId: string): DevelopmentTask | undefined {
    const task = this.getTask(taskId);
    if (!task) {
      return undefined;
    }

    const updated = { ...task, status: "queued" as const, updatedAt: nowIso() };
    this.persistTask(updated);
    this.appendTaskEvent(taskId, "task.queued", "user", "user", {});
    return updated;
  }

  cancelTask(taskId: string, cancelledBy = "operator"): DevelopmentTask | undefined {
    const task = this.getTask(taskId);
    if (!task) {
      return undefined;
    }

    const updated = {
      ...task,
      status: "cancelled" as const,
      updatedAt: nowIso(),
      completedAt: null,
    };
    this.persistTask(updated);
    this.appendTaskEvent(taskId, "task.cancelled", "user", cancelledBy, {});
    return updated;
  }

  retryTask(taskId: string, retriedBy = "operator"): DevelopmentTask | undefined {
    const task = this.getTask(taskId);
    if (!task) {
      return undefined;
    }

    const updated = {
      ...task,
      status: "queued" as const,
      currentStage: task.currentStage,
      updatedAt: nowIso(),
      completedAt: null,
    };

    this.persistTask(updated);
    this.appendTaskEvent(taskId, "task.retried", "user", retriedBy, {});
    return updated;
  }

  listTasks(): DevelopmentTask[] {
    const rows = this.db
      .prepare(`SELECT task_json FROM development_tasks ORDER BY updated_at DESC`)
      .all() as Array<{ task_json: string }>;

    return rows.map((row) => developmentTaskSchema.parse(JSON.parse(row.task_json)));
  }

  getTask(id: string): DevelopmentTask | undefined {
    const row = this.db
      .prepare(`SELECT task_json FROM development_tasks WHERE id = ?`)
      .get(id) as { task_json: string } | undefined;

    return row ? developmentTaskSchema.parse(JSON.parse(row.task_json)) : undefined;
  }

  updateTask(task: DevelopmentTask): DevelopmentTask {
    const normalized = developmentTaskSchema.parse(task);
    this.persistTask(normalized);
    return normalized;
  }

  private persistTask(task: DevelopmentTask): void {
    this.db
      .prepare(`
        UPDATE development_tasks
        SET task_json = ?, status = ?, current_stage = ?, updated_at = ?, completed_at = ?
        WHERE id = ?
      `)
      .run(
        JSON.stringify(task),
        task.status,
        task.currentStage ?? null,
        task.updatedAt,
        task.completedAt,
        task.id,
      );
  }

  claimQueuedTask(workerId: string): DevelopmentTask | undefined {
    const row = this.db
      .prepare(`
        SELECT id, task_json
        FROM development_tasks
        WHERE status = 'queued'
        ORDER BY updated_at ASC
        LIMIT 1
      `)
      .get() as { id: string; task_json: string } | undefined;

    if (!row) {
      return undefined;
    }

    const task = developmentTaskSchema.parse(JSON.parse(row.task_json));
    const resumeStage = task.currentStage ?? "clarification";
    const resumeStatus =
      resumeStage in stageToStatus
        ? stageToStatus[resumeStage as keyof typeof stageToStatus]
        : "reviewing";
    const claimed = {
      ...task,
      status: resumeStatus,
      currentStage: resumeStage,
      updatedAt: nowIso(),
    };

    this.db
      .prepare(`
        UPDATE development_tasks
        SET task_json = ?, status = ?, current_stage = ?, updated_at = ?, locked_by = ?
        WHERE id = ? AND status = 'queued'
      `)
      .run(
        JSON.stringify(claimed),
        claimed.status,
        claimed.currentStage,
        claimed.updatedAt,
        workerId,
        claimed.id,
      );

    this.appendTaskEvent(claimed.id, "task.claimed", "worker", workerId, {
      stage: claimed.currentStage,
    });

    return claimed;
  }

  setTaskStage(taskId: string, stage: StageName): DevelopmentTask | undefined {
    const task = this.getTask(taskId);
    if (!task) {
      return undefined;
    }

    const isCoreStage = stage in stageToStatus;
    const nextStatus = isCoreStage
      ? stageToStatus[stage as keyof typeof stageToStatus]
      : "reviewing";

    const updated = {
      ...task,
      currentStage: stage,
      status: nextStatus,
      updatedAt: nowIso(),
    };

    this.persistTask(updated);
    this.appendTaskEvent(taskId, "task.stage.changed", "system", "store", { stage });
    return updated;
  }

  completeTask(taskId: string, status: "completed" | "failed" | "blocked" | "cancelled"): DevelopmentTask | undefined {
    const task = this.getTask(taskId);
    if (!task) {
      return undefined;
    }

    const timestamp = nowIso();
    const updated = {
      ...task,
      status,
      updatedAt: timestamp,
      completedAt: status === "completed" ? timestamp : null,
    };

    this.persistTask(updated);
    this.appendTaskEvent(taskId, `task.${status}`, "system", "store", {});
    return updated;
  }

  createStageRun(
    taskId: string,
    stageName: StageName,
    agentName: string,
    inputArtifactIds: string[] = [],
  ): TaskStageRun {
    const attempt = this.countStageRuns(taskId, stageName) + 1;
    const run = taskStageRunSchema.parse({
      id: createId("run"),
      developmentTaskId: taskId,
      stageName,
      attemptNumber: attempt,
      agentName,
      status: "in_progress",
      startedAt: nowIso(),
      endedAt: null,
      inputArtifactIds,
      outputArtifactIds: [],
      summary: "",
    });

    this.db
      .prepare(`
        INSERT INTO task_stage_runs
          (id, development_task_id, stage_name, attempt_number, stage_run_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        run.id,
        run.developmentTaskId,
        run.stageName,
        run.attemptNumber,
        JSON.stringify(run),
        run.startedAt,
      );

    return run;
  }

  completeStageRun(
    runId: string,
    status: TaskStageRun["status"],
    summary: string,
    outputArtifactIds: string[] = [],
  ): TaskStageRun | undefined {
    const row = this.db
      .prepare(`SELECT stage_run_json FROM task_stage_runs WHERE id = ?`)
      .get(runId) as { stage_run_json: string } | undefined;
    if (!row) {
      return undefined;
    }

    const run = taskStageRunSchema.parse(JSON.parse(row.stage_run_json));
    const updated = {
      ...run,
      status,
      summary,
      outputArtifactIds,
      endedAt: nowIso(),
    };

    this.db
      .prepare(`UPDATE task_stage_runs SET stage_run_json = ? WHERE id = ?`)
      .run(JSON.stringify(updated), runId);

    return updated;
  }

  listStageRuns(taskId: string): TaskStageRun[] {
    const rows = this.db
      .prepare(`
        SELECT stage_run_json
        FROM task_stage_runs
        WHERE development_task_id = ?
        ORDER BY created_at ASC
      `)
      .all(taskId) as Array<{ stage_run_json: string }>;

    return rows.map((row) => taskStageRunSchema.parse(JSON.parse(row.stage_run_json)));
  }

  private countStageRuns(taskId: string, stageName: StageName): number {
    const row = this.db
      .prepare(`
        SELECT COUNT(*) AS count
        FROM task_stage_runs
        WHERE development_task_id = ? AND stage_name = ?
      `)
      .get(taskId, stageName) as { count: number };

    return row.count;
  }

  saveArtifact(input: CreateArtifactInput): Artifact {
    const artifact: Artifact = {
      id: createId("artifact"),
      createdAt: nowIso(),
      ...input,
    };

    this.db
      .prepare(`
        INSERT INTO artifacts (id, development_task_id, artifact_json, created_at)
        VALUES (?, ?, ?, ?)
      `)
      .run(
        artifact.id,
        artifact.developmentTaskId,
        JSON.stringify(artifact),
        artifact.createdAt,
      );

    return artifact;
  }

  listArtifacts(taskId: string): Artifact[] {
    const rows = this.db
      .prepare(`
        SELECT artifact_json
        FROM artifacts
        WHERE development_task_id = ?
        ORDER BY created_at ASC
      `)
      .all(taskId) as Array<{ artifact_json: string }>;

    return rows.map((row) => JSON.parse(row.artifact_json) as Artifact);
  }

  getArtifact(artifactId: string): Artifact | undefined {
    const row = this.db
      .prepare(`SELECT artifact_json FROM artifacts WHERE id = ?`)
      .get(artifactId) as { artifact_json: string } | undefined;

    return row ? (JSON.parse(row.artifact_json) as Artifact) : undefined;
  }

  saveExecutionPlan(plan: Omit<ExecutionPlan, "id" | "createdAt">): ExecutionPlan {
    const createdAt = nowIso();
    const stored: ExecutionPlan = {
      id: createId("plan"),
      createdAt,
      ...plan,
    };

    this.db
      .prepare(`
        INSERT INTO execution_plans (id, development_task_id, plan_version, plan_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(
        stored.id,
        stored.developmentTaskId,
        stored.planVersion,
        JSON.stringify(stored),
        createdAt,
      );

    return stored;
  }

  createAgentRun(input: CreateAgentRunInput): AgentRun {
    const agentRun: AgentRun = {
      id: createId("agentrun"),
      createdAt: nowIso(),
      ...input,
    };

    this.db
      .prepare(`
        INSERT INTO agent_runs (id, task_stage_run_id, agent_run_json, created_at)
        VALUES (?, ?, ?, ?)
      `)
      .run(
        agentRun.id,
        agentRun.taskStageRunId,
        JSON.stringify(agentRun),
        agentRun.createdAt,
      );

    return agentRun;
  }

  updateAgentRun(agentRun: AgentRun): AgentRun {
    this.db
      .prepare(`
        UPDATE agent_runs
        SET agent_run_json = ?, created_at = ?
        WHERE id = ?
      `)
      .run(JSON.stringify(agentRun), agentRun.createdAt, agentRun.id);

    return agentRun;
  }

  listAgentRunsForTask(taskId: string): AgentRun[] {
    const rows = this.db
      .prepare(`
        SELECT ar.agent_run_json
        FROM agent_runs ar
        INNER JOIN task_stage_runs tsr ON tsr.id = ar.task_stage_run_id
        WHERE tsr.development_task_id = ?
        ORDER BY ar.created_at ASC
      `)
      .all(taskId) as Array<{ agent_run_json: string }>;

    return rows.map((row) => JSON.parse(row.agent_run_json) as AgentRun);
  }

  saveToolInvocation(input: CreateToolInvocationInput): ToolInvocation {
    const toolInvocation: ToolInvocation = {
      id: createId("toolinv"),
      createdAt: nowIso(),
      ...input,
    };

    this.db
      .prepare(`
        INSERT INTO tool_invocations (id, agent_run_id, tool_invocation_json, created_at)
        VALUES (?, ?, ?, ?)
      `)
      .run(
        toolInvocation.id,
        toolInvocation.agentRunId,
        JSON.stringify(toolInvocation),
        toolInvocation.createdAt,
      );

    return toolInvocation;
  }

  listToolInvocationsForTask(taskId: string): ToolInvocation[] {
    const rows = this.db
      .prepare(`
        SELECT ti.tool_invocation_json
        FROM tool_invocations ti
        INNER JOIN agent_runs ar ON ar.id = ti.agent_run_id
        INNER JOIN task_stage_runs tsr ON tsr.id = ar.task_stage_run_id
        WHERE tsr.development_task_id = ?
        ORDER BY ti.created_at ASC
      `)
      .all(taskId) as Array<{ tool_invocation_json: string }>;

    return rows.map((row) => JSON.parse(row.tool_invocation_json) as ToolInvocation);
  }

  createContextSnapshot(input: CreateContextSnapshotInput): ContextSnapshotRecord {
    const snapshot: ContextSnapshotRecord = {
      id: createId("ctxsnap"),
      createdAt: nowIso(),
      ...input,
    };

    this.db
      .prepare(`
        INSERT INTO context_snapshots (id, agent_run_id, context_snapshot_json, created_at)
        VALUES (?, ?, ?, ?)
      `)
      .run(
        snapshot.id,
        snapshot.agentRunId,
        JSON.stringify(snapshot),
        snapshot.createdAt,
      );

    return snapshot;
  }

  listContextSnapshotsForTask(taskId: string): ContextSnapshotRecord[] {
    const rows = this.db
      .prepare(`
        SELECT cs.context_snapshot_json
        FROM context_snapshots cs
        INNER JOIN agent_runs ar ON ar.id = cs.agent_run_id
        INNER JOIN task_stage_runs tsr ON tsr.id = ar.task_stage_run_id
        WHERE tsr.development_task_id = ?
        ORDER BY cs.created_at ASC
      `)
      .all(taskId) as Array<{ context_snapshot_json: string }>;

    return rows.map((row) => JSON.parse(row.context_snapshot_json) as ContextSnapshotRecord);
  }

  listExecutionPlans(taskId: string): ExecutionPlan[] {
    const rows = this.db
      .prepare(`
        SELECT plan_json
        FROM execution_plans
        WHERE development_task_id = ?
        ORDER BY plan_version ASC
      `)
      .all(taskId) as Array<{ plan_json: string }>;

    return rows.map((row) => JSON.parse(row.plan_json) as ExecutionPlan);
  }

  saveMemoryRecord(record: Omit<MemoryRecord, "id" | "createdAt">): MemoryRecord {
    const stored: MemoryRecord = {
      id: createId("mem"),
      createdAt: nowIso(),
      ...record,
    };

    this.db
      .prepare(`
        INSERT INTO memory_records
          (id, scope, repository_profile_id, development_task_id, memory_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        stored.id,
        stored.scope,
        stored.repositoryProfileId,
        stored.developmentTaskId,
        JSON.stringify(stored),
        stored.createdAt,
      );

    return stored;
  }

  searchMemory(scope: "task" | "repository", query: string, repositoryProfileId?: string, developmentTaskId?: string): MemoryRecord[] {
    const rows = this.db
      .prepare(`
        SELECT memory_json
        FROM memory_records
        WHERE scope = ?
          AND (? IS NULL OR repository_profile_id = ?)
          AND (? IS NULL OR development_task_id = ?)
          AND lower(memory_json) LIKE '%' || lower(?) || '%'
        ORDER BY created_at DESC
        LIMIT 12
      `)
      .all(
        scope,
        repositoryProfileId ?? null,
        repositoryProfileId ?? null,
        developmentTaskId ?? null,
        developmentTaskId ?? null,
        query,
      ) as Array<{ memory_json: string }>;

    return rows.map((row) => JSON.parse(row.memory_json) as MemoryRecord);
  }

  listTaskMemoryRecords(taskId: string): MemoryRecord[] {
    const rows = this.db
      .prepare(`
        SELECT memory_json
        FROM memory_records
        WHERE scope = 'task' AND development_task_id = ?
        ORDER BY created_at DESC
      `)
      .all(taskId) as Array<{ memory_json: string }>;

    return rows.map((row) => JSON.parse(row.memory_json) as MemoryRecord);
  }

  listRepositoryMemoryRecords(repositoryProfileId: string): MemoryRecord[] {
    const rows = this.db
      .prepare(`
        SELECT memory_json
        FROM memory_records
        WHERE scope = 'repository' AND repository_profile_id = ?
        ORDER BY created_at DESC
      `)
      .all(repositoryProfileId) as Array<{ memory_json: string }>;

    return rows.map((row) => JSON.parse(row.memory_json) as MemoryRecord);
  }

  createApprovalRequest(input: CreateApprovalInput): ApprovalRequest {
    const approval: ApprovalRequest = {
      id: createId("approval"),
      status: "pending",
      approvedBy: null,
      approvedAt: null,
      createdAt: nowIso(),
      ...input,
    };

    this.db
      .prepare(`
        INSERT INTO approval_requests (id, development_task_id, status, approval_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(
        approval.id,
        approval.developmentTaskId,
        approval.status,
        JSON.stringify(approval),
        approval.createdAt,
      );

    this.appendTaskEvent(approval.developmentTaskId, "approval.requested", "agent", approval.requestedByAgent, {
      approvalRequestId: approval.id,
      actionType: approval.actionType,
    });

    return approval;
  }

  createHandoffRequest(input: CreateHandoffInput): HandoffRequest {
    const handoff: HandoffRequest = {
      id: createId("handoff"),
      status: "pending",
      response: null,
      respondedBy: null,
      respondedAt: null,
      createdAt: nowIso(),
      ...input,
    };

    this.db
      .prepare(`
        INSERT INTO handoff_requests (id, development_task_id, status, handoff_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(
        handoff.id,
        handoff.developmentTaskId,
        handoff.status,
        JSON.stringify(handoff),
        handoff.createdAt,
      );

    this.appendTaskEvent(
      handoff.developmentTaskId,
      "handoff.requested",
      "agent",
      handoff.requestedByAgent,
      { handoffRequestId: handoff.id, handoffType: handoff.handoffType },
    );

    return handoff;
  }

  listApprovalRequests(taskId?: string): ApprovalRequest[] {
    const rows = taskId
      ? (this.db
          .prepare(`
            SELECT approval_json
            FROM approval_requests
            WHERE development_task_id = ?
            ORDER BY created_at DESC
          `)
          .all(taskId) as Array<{ approval_json: string }>)
      : (this.db
          .prepare(`
            SELECT approval_json
            FROM approval_requests
            ORDER BY created_at DESC
          `)
          .all() as Array<{ approval_json: string }>);

    return rows.map((row) => JSON.parse(row.approval_json) as ApprovalRequest);
  }

  listHandoffRequests(taskId?: string): HandoffRequest[] {
    const rows = taskId
      ? (this.db
          .prepare(`
            SELECT handoff_json
            FROM handoff_requests
            WHERE development_task_id = ?
            ORDER BY created_at DESC
          `)
          .all(taskId) as Array<{ handoff_json: string }>)
      : (this.db
          .prepare(`
            SELECT handoff_json
            FROM handoff_requests
            ORDER BY created_at DESC
          `)
          .all() as Array<{ handoff_json: string }>);

    return rows.map((row) => JSON.parse(row.handoff_json) as HandoffRequest);
  }

  resolveApprovalRequest(id: string, approved: boolean, approvedBy: string): ApprovalRequest | undefined {
    const row = this.db
      .prepare(`SELECT approval_json FROM approval_requests WHERE id = ?`)
      .get(id) as { approval_json: string } | undefined;
    if (!row) {
      return undefined;
    }

    const approval = JSON.parse(row.approval_json) as ApprovalRequest;
    const updated: ApprovalRequest = {
      ...approval,
      status: approved ? "approved" : "rejected",
      approvedBy,
      approvedAt: nowIso(),
    };

    this.db
      .prepare(`UPDATE approval_requests SET status = ?, approval_json = ? WHERE id = ?`)
      .run(updated.status, JSON.stringify(updated), id);

    this.appendTaskEvent(
      updated.developmentTaskId,
      approved ? "approval.approved" : "approval.rejected",
      "user",
      approvedBy,
      { approvalRequestId: updated.id, actionType: updated.actionType },
    );

    return updated;
  }

  resolveHandoffRequest(
    id: string,
    resolved: boolean,
    respondedBy: string,
    response: string,
  ): HandoffRequest | undefined {
    const row = this.db
      .prepare(`SELECT handoff_json FROM handoff_requests WHERE id = ?`)
      .get(id) as { handoff_json: string } | undefined;
    if (!row) {
      return undefined;
    }

    const handoff = JSON.parse(row.handoff_json) as HandoffRequest;
    const updated: HandoffRequest = {
      ...handoff,
      status: resolved ? "resolved" : "declined",
      response,
      respondedBy,
      respondedAt: nowIso(),
    };

    this.db
      .prepare(`UPDATE handoff_requests SET status = ?, handoff_json = ? WHERE id = ?`)
      .run(updated.status, JSON.stringify(updated), id);

    this.appendTaskEvent(
      updated.developmentTaskId,
      resolved ? "handoff.resolved" : "handoff.declined",
      "user",
      respondedBy,
      { handoffRequestId: updated.id, handoffType: updated.handoffType },
    );

    return updated;
  }

  savePullRequestCandidate(input: CreatePullRequestCandidateInput): PullRequestCandidate {
    const candidate: PullRequestCandidate = {
      id: createId("prc"),
      createdAt: nowIso(),
      ...input,
    };

    this.db
      .prepare(`
        INSERT INTO pull_request_candidates (id, development_task_id, candidate_json, created_at)
        VALUES (?, ?, ?, ?)
      `)
      .run(
        candidate.id,
        candidate.developmentTaskId,
        JSON.stringify(candidate),
        candidate.createdAt,
      );

    return candidate;
  }

  updatePullRequestCandidate(candidate: PullRequestCandidate): PullRequestCandidate {
    const normalized = {
      ...candidate,
    };

    this.db
      .prepare(`
        UPDATE pull_request_candidates
        SET candidate_json = ?, created_at = ?
        WHERE id = ?
      `)
      .run(JSON.stringify(normalized), normalized.createdAt, normalized.id);

    return normalized;
  }

  getPullRequestCandidateByBranchName(branchName: string): PullRequestCandidate | undefined {
    const rows = this.db
      .prepare(`
        SELECT candidate_json
        FROM pull_request_candidates
        ORDER BY created_at DESC
      `)
      .all() as Array<{ candidate_json: string }>;

    return rows
      .map((row) => JSON.parse(row.candidate_json) as PullRequestCandidate)
      .find((candidate) => candidate.branchName === branchName);
  }

  getPullRequestCandidateByNumber(pullRequestNumber: number): PullRequestCandidate | undefined {
    const rows = this.db
      .prepare(`
        SELECT candidate_json
        FROM pull_request_candidates
        ORDER BY created_at DESC
      `)
      .all() as Array<{ candidate_json: string }>;

    return rows
      .map((row) => JSON.parse(row.candidate_json) as PullRequestCandidate)
      .find((candidate) => candidate.pullRequestNumber === pullRequestNumber);
  }

  getPullRequestCandidate(taskId: string): PullRequestCandidate | undefined {
    const row = this.db
      .prepare(`
        SELECT candidate_json
        FROM pull_request_candidates
        WHERE development_task_id = ?
        ORDER BY created_at DESC
        LIMIT 1
      `)
      .get(taskId) as { candidate_json: string } | undefined;

    return row ? (JSON.parse(row.candidate_json) as PullRequestCandidate) : undefined;
  }

  appendTaskEvent(
    developmentTaskId: string,
    eventType: string,
    actorType: TaskEvent["actorType"],
    actorId: string,
    payload: Record<string, unknown>,
  ): TaskEvent {
    const event: TaskEvent = {
      id: createId("event"),
      developmentTaskId,
      eventType,
      actorType,
      actorId,
      payload,
      createdAt: nowIso(),
    };

    this.db
      .prepare(`
        INSERT INTO task_events (id, development_task_id, event_json, created_at)
        VALUES (?, ?, ?, ?)
      `)
      .run(event.id, developmentTaskId, JSON.stringify(event), event.createdAt);

    return event;
  }

  listTaskEvents(taskId?: string): TaskEvent[] {
    const rows = taskId
      ? (this.db
          .prepare(`
            SELECT event_json
            FROM task_events
            WHERE development_task_id = ?
            ORDER BY seq ASC
          `)
          .all(taskId) as Array<{ event_json: string }>)
      : (this.db
          .prepare(`
            SELECT event_json
            FROM task_events
            ORDER BY seq ASC
          `)
          .all() as Array<{ event_json: string }>);

    return rows.map((row) => JSON.parse(row.event_json) as TaskEvent);
  }

  getLatestEventSequence(taskId?: string): number {
    const row = taskId
      ? (this.db
          .prepare(`
            SELECT MAX(seq) AS seq
            FROM task_events
            WHERE development_task_id = ?
          `)
          .get(taskId) as { seq: number | null })
      : (this.db
          .prepare(`
            SELECT MAX(seq) AS seq
            FROM task_events
          `)
          .get() as { seq: number | null });

    return row.seq ?? 0;
  }
}

let singletonStore: PlatformStore | undefined;

export function getPlatformStore(): PlatformStore {
  if (!singletonStore) {
    singletonStore = new PlatformStore(process.env.AGENT_DB_PATH || ".data/agent.db");
  }

  return singletonStore;
}
