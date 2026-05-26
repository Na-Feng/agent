import { existsSync } from "node:fs";
import { join } from "node:path";
import { buildContextPacket } from "@agent/context-manager";
import { runCommand } from "@agent/command-runner";
import type {
  Artifact,
  ContextPacket,
  CoreStage,
  DevelopmentTask,
  ExecutionPlan,
  GatewayToolCall,
  GatewayResponse,
  MemoryRecord,
  RepositoryProfile,
  StageName,
} from "@agent/contracts";
import { createId } from "@agent/contracts";
import { getAgentName, buildStageSystemPrompt, stageOutputSchemas } from "@agent/agents";
import { type ArtifactStore, getArtifactStore } from "@agent/artifact-store";
import { GithubAdapter } from "@agent/github-adapter";
import type { LlmGateway } from "@agent/llm-gateway";
import { createLlmGateway } from "@agent/llm-gateway";
import { MemorySystem } from "@agent/memory-system";
import { PlanManager } from "@agent/plan-manager";
import {
  classifyCommandRisk,
  evaluateToolPolicy,
  requiresProtectedPathApproval,
} from "@agent/policy-engine";
import {
  ReactLoopInterruptionError,
  runReactLoop,
  type ReactLoopResult,
} from "@agent/react-runtime";
import { getToolDefinition, getToolsForAgent } from "@agent/tool-registry";
import {
  applyWorkspacePatch,
  checkoutWorkspaceBranch,
  getPatchChangedPaths,
  getWorkspaceDiff,
  listWorkspaceEntries,
  readWorkspaceFile,
  searchWorkspace,
  writeWorkspaceFile,
} from "@agent/workspace-runner";
import { getPlatformStore } from "@agent/platform-store";
import { z } from "zod";

export type ExecuteStageInput = {
  stageRunId: string;
  task: DevelopmentTask;
  profile: RepositoryProfile;
  stage: StageName;
  workspaceRoot: string;
  priorArtifacts?: Artifact[];
};

export type ExecuteStageResult = {
  stage: StageName;
  summary: string;
  artifactIds: string[];
  toolCallIds: string[];
  memoryRecordIds: string[];
  plan?: ExecutionPlan;
  decision: Record<string, unknown>;
};

type StageLoopResult = ReactLoopResult<unknown>;

export class AgentRuntime {
  private readonly gateway: LlmGateway;

  private readonly memorySystem: MemorySystem;

  private readonly planManager: PlanManager;

  private readonly artifactStore: ArtifactStore;

  private readonly githubAdapter: GithubAdapter;

  constructor(options?: {
    gateway?: LlmGateway;
    memorySystem?: MemorySystem;
    planManager?: PlanManager;
    artifactStore?: ArtifactStore;
    githubAdapter?: GithubAdapter;
  }) {
    this.gateway = options?.gateway ?? createLlmGateway();
    this.memorySystem = options?.memorySystem ?? new MemorySystem();
    this.planManager = options?.planManager ?? new PlanManager();
    this.artifactStore = options?.artifactStore ?? getArtifactStore();
    this.githubAdapter = options?.githubAdapter ?? new GithubAdapter();
  }

  async executeStage({
    stageRunId,
    task,
    profile,
    stage,
    workspaceRoot,
    priorArtifacts = [],
  }: ExecuteStageInput): Promise<ExecuteStageResult> {
    const agentName = getAgentName(stage);
    const latestPlan = this.planManager.getLatestPlan(task.id);
    const repositoryMemoryRecords = profile.memoryPolicy.allowCrossTaskRecall
      ? this.memorySystem.searchRepositoryMemory(profile.id, task.objective)
      : [];
    const memoryRecords = [
      ...this.memorySystem.searchTaskMemory(task.id, task.title),
      ...repositoryMemoryRecords,
    ];
    const relevantFiles =
      [
        "research",
        "implementation",
        "review",
        "security",
        "performance",
        "documentation",
      ].includes(stage)
        ? listWorkspaceEntries(workspaceRoot).slice(0, 24)
        : [];

    const contextPacket = buildContextPacket({
      stage,
      task,
      profile,
      artifactRefs: priorArtifacts.map((artifact) => artifact.id),
      memoryRecords,
      relevantFiles,
      summary: `${stage} stage for ${task.title}`,
    });

    const userPrompt = this.buildUserPrompt(
      stage,
      task,
      profile,
      contextPacket,
      latestPlan,
      memoryRecords,
      priorArtifacts,
    );
    const schema = this.getStageSchema(stage);
    const tools = this.buildGatewayTools(agentName, profile);
    const modelPolicy = this.getModelPolicy(stage, profile);
    const store = getPlatformStore();
    const contextArtifact = this.artifactStore.saveText(
      task.id,
      "context-snapshot",
      `Context packet for ${agentName}`,
      JSON.stringify(
        {
          contextPacket,
          latestPlan,
          recalledMemory: memoryRecords.slice(0, 8).map((record) => ({
            id: record.id,
            scope: record.scope,
            summary: record.summary,
            freshnessRef: record.freshnessRef,
          })),
          priorArtifactSummaries: priorArtifacts.slice(-8).map((artifact) => ({
            id: artifact.id,
            kind: artifact.kind,
            summary: artifact.summary,
          })),
          artifactRefs: priorArtifacts.map((artifact) => artifact.id),
        },
        null,
        2,
      ),
      "application/json",
    );
    let agentRun = store.createAgentRun({
      taskStageRunId: stageRunId,
      modelProvider: modelPolicy.provider,
      modelName: modelPolicy.model,
      promptVersion: "v1",
      inputTokens: 0,
      outputTokens: 0,
      stopReason: "pending",
      latencyMs: 0,
      decisionJson: {},
      contextSnapshotId: null,
      reactStepCount: 0,
      stdoutArtifactId: null,
      stderrArtifactId: null,
    });
    const contextSnapshot = store.createContextSnapshot({
      agentRunId: agentRun.id,
      stageName: stage,
      budgetTokens: contextPacket.tokenBudget,
      sourceManifestJson: {
        relevantFiles: contextPacket.relevantFiles,
        artifactRefs: contextPacket.artifactRefs,
        memoryRefs: contextPacket.memoryRefs,
        objective: contextPacket.objective,
      },
      summaryArtifactId: contextArtifact.id,
    });
    agentRun = store.updateAgentRun({
      ...agentRun,
      contextSnapshotId: contextSnapshot.id,
    });

    const loopStartedAt = Date.now();
    const loopResult: StageLoopResult =
      stage === "testing" && this.shouldUseProfileDrivenTesting(workspaceRoot)
        ? await this.executeProfileDrivenTestingStage({
            agentRunId: agentRun.id,
            task,
            profile,
            workspaceRoot,
          })
        : await runReactLoop({
            gateway: this.gateway,
            provider: modelPolicy.provider,
            model: modelPolicy.model,
            systemPrompt: buildStageSystemPrompt(stage, {
              task,
              profile,
              contextPacket,
              latestPlan,
            }),
            userPrompt,
            tools,
            maxSteps:
              stage === "implementation"
                ? profile.reactBudget.implementationMaxSteps
                : profile.reactBudget.defaultMaxSteps,
            schema,
            toolExecutor: (toolCall) =>
              this.executeTool(toolCall, {
                agentRunId: agentRun.id,
                task,
                profile,
                workspaceRoot,
              }),
            metadata: {
              taskId: task.id,
              agentName,
              stageName: stage,
            },
          });
    const latencyMs = Date.now() - loopStartedAt;

    const usage = loopResult.rawResponses.reduce(
      (totals, response) => ({
        inputTokens: totals.inputTokens + response.usage.inputTokens,
        outputTokens: totals.outputTokens + response.usage.outputTokens,
      }),
      { inputTokens: 0, outputTokens: 0 },
    );
    const stopReason =
      loopResult.rawResponses.at(-1)?.stopReason ?? "completed";

    const stageDecision = loopResult.interruption?.decision ?? (loopResult.data as Record<string, unknown>);
    const summary = loopResult.interruption?.summary ?? this.buildSummary(stage, loopResult.data);
    const responseArtifact = this.artifactStore.saveText(
      task.id,
      `stage-${stage}`,
      summary,
      JSON.stringify(stageDecision, null, 2),
      "application/json",
    );

    const artifactIds = [...loopResult.toolArtifactIds, responseArtifact.id];
    const memoryWrites: string[] = [];
    const commandArtifacts = loopResult.toolArtifactIds.filter((artifactId) => {
      const artifact = store.getArtifact(artifactId);
      return artifact?.kind === "command-stdout" || artifact?.kind === "command-stderr";
    });

    store.updateAgentRun({
      ...agentRun,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      stopReason: loopResult.interruption ? "interrupted" : stopReason,
      latencyMs,
      decisionJson: stageDecision,
      reactStepCount: loopResult.rawResponses.length,
      stdoutArtifactId:
        commandArtifacts.find((artifactId) => store.getArtifact(artifactId)?.kind === "command-stdout") ??
        null,
      stderrArtifactId:
        commandArtifacts.find((artifactId) => store.getArtifact(artifactId)?.kind === "command-stderr") ??
        null,
    });

    const taskMemory = this.memorySystem.writeTaskMemory(
      task.id,
      profile.id,
      `${agentName}: ${summary}`,
      responseArtifact.id,
    );
    memoryWrites.push(taskMemory.id);

    if (profile.memoryPolicy.enableRepositoryMemory) {
      const freshnessRef = await this.resolveRepositoryFreshnessRef(
        workspaceRoot,
        task.targetBranch,
      );
      const existingSummaries = new Set(
        store
          .listRepositoryMemoryRecords(profile.id)
          .map((record) => record.summary),
      );
      const repositoryMemorySummaries = this.buildRepositoryMemorySummaries(
        stage,
        loopResult.data,
      );

      for (const repositorySummary of repositoryMemorySummaries) {
        if (existingSummaries.has(repositorySummary)) {
          continue;
        }

        const repositoryMemory = this.memorySystem.writeRepositoryMemory(
          profile.id,
          repositorySummary,
          freshnessRef,
          responseArtifact.id,
        );
        existingSummaries.add(repositorySummary);
        memoryWrites.push(repositoryMemory.id);
      }
    }

    let plan: ExecutionPlan | undefined;
    if (!loopResult.interruption && stage === "planning") {
      const planningData = loopResult.data as z.infer<typeof stageOutputSchemas.planning>;
      plan = this.planManager.createPlan({
        developmentTaskId: task.id,
        planVersion: this.planManager.nextPlanVersion(task.id),
        sourceStageRunId: createId("source"),
        summary: planningData.changePlan.join(" "),
        changePlan: planningData.changePlan,
        testPlan: planningData.testPlan,
        assumptions: [],
        openRisks: [`Risk level: ${planningData.riskLevel}`],
        recommendedOptionalAgents: planningData.recommendedOptionalAgents,
        status: "accepted",
      });
    }

    if (!loopResult.interruption && stage === "implementation") {
      const implementationData = loopResult.data as z.infer<typeof stageOutputSchemas.implementation>;
      const implementationNote = [
        "# Implementation Summary",
        "",
        `Task: ${task.title}`,
        "",
        "Changed files:",
        ...implementationData.changedFiles.map((file) => `- ${file}`),
      ].join("\n");

      writeWorkspaceFile(workspaceRoot, "AGENT_IMPLEMENTATION.md", implementationNote);
    }

    return {
      stage,
      summary,
      artifactIds,
      toolCallIds: loopResult.toolCalls.map((toolCall) => toolCall.id),
      memoryRecordIds: memoryWrites,
      plan,
      decision: stageDecision,
    };
  }

  private getStageSchema(stage: StageName): z.ZodTypeAny {
    return stageOutputSchemas[stage];
  }

  private getModelPolicy(stage: StageName, profile: RepositoryProfile) {
    switch (stage) {
      case "clarification":
      case "research":
      case "planning":
      case "implementation":
      case "testing":
      case "review":
      case "pr":
        return profile.llmPolicy[stage];
      case "security":
      case "performance":
        return profile.llmPolicy.review;
      case "documentation":
        return profile.llmPolicy.planning;
      default:
        return profile.llmPolicy.review;
    }
  }

  private buildGatewayTools(agentName: string, profile: RepositoryProfile) {
    return getToolsForAgent(agentName)
      .filter((tool) => evaluateToolPolicy(profile, tool).allowed)
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        requiresApproval: evaluateToolPolicy(profile, tool).requiresApproval,
      }));
  }

  private buildUserPrompt(
    stage: StageName,
    task: DevelopmentTask,
    profile: RepositoryProfile,
    contextPacket: ContextPacket,
    latestPlan?: ExecutionPlan,
    memoryRecords: MemoryRecord[] = [],
    priorArtifacts: Artifact[] = [],
  ): string {
    return [
      "Return JSON only.",
      `Stage: ${stage}`,
      `Task: ${task.title}`,
      `Objective: ${task.objective}`,
      `Acceptance criteria: ${task.acceptanceCriteria.join(" | ")}`,
      `Repository profile: ${profile.owner}/${profile.repo}`,
      `Context packet: ${JSON.stringify(contextPacket)}`,
      `Recalled memory: ${JSON.stringify(
        memoryRecords.slice(0, 8).map((record) => ({
          scope: record.scope,
          summary: record.summary,
          freshnessRef: record.freshnessRef,
        })),
      )}`,
      `Prior artifacts: ${JSON.stringify(
        priorArtifacts.slice(-8).map((artifact) => ({
          kind: artifact.kind,
          summary: artifact.summary,
        })),
      )}`,
      latestPlan ? `Latest execution plan: ${JSON.stringify(latestPlan)}` : "No plan yet.",
    ].join("\n");
  }

  private buildSummary(stage: StageName, data: unknown): string {
    switch (stage) {
      case "clarification":
        return `Clarification complete: ${(data as { taskReadiness?: string }).taskReadiness ?? "unknown"}`;
      case "research":
        return `Research gathered ${(data as { relevantFiles?: string[] }).relevantFiles?.length ?? 0} relevant files.`;
      case "planning":
        return `Planning produced ${(data as { changePlan?: string[] }).changePlan?.length ?? 0} change steps.`;
      case "implementation":
        return `Implementation touched ${(data as { changedFiles?: string[] }).changedFiles?.length ?? 0} files.`;
      case "testing":
        return `Testing result: ${(data as { result?: string }).result ?? "unknown"}.`;
      case "review":
        return `Review decision: ${(data as { reviewDecision?: string }).reviewDecision ?? "unknown"}.`;
      case "security":
        return `Security decision: ${(data as { securityDecision?: string }).securityDecision ?? "unknown"}.`;
      case "performance":
        return `Performance decision: ${(data as { performanceDecision?: string }).performanceDecision ?? "unknown"}.`;
      case "documentation":
        return `Documentation decision: ${(data as { documentationDecision?: string }).documentationDecision ?? "unknown"}.`;
      case "pr":
        return `PR candidate prepared.`;
      default:
        return `${stage} completed.`;
    }
  }

  private async resolveRepositoryFreshnessRef(
    workspaceRoot: string,
    targetBranch: string,
  ): Promise<string> {
    const sha = await runCommand("git rev-parse HEAD", {
      cwd: workspaceRoot,
      timeoutMs: 10_000,
    }).catch(() => null);

    if (sha && sha.exitCode === 0 && sha.stdout.trim().length > 0) {
      return `commit:${sha.stdout.trim()}`;
    }

    return `branch:${targetBranch}`;
  }

  private buildRepositoryMemorySummaries(stage: StageName, data: unknown): string[] {
    switch (stage) {
      case "research": {
        const researchData = data as z.infer<typeof stageOutputSchemas.research>;
        return [
          ...researchData.architectureNotes.map((note) => `Architecture note: ${note}`),
          ...researchData.risks.map((risk) => `Repository risk: ${risk}`),
          researchData.relevantFiles.length > 0
            ? `Relevant files for similar tasks: ${researchData.relevantFiles.join(", ")}`
            : "",
        ]
          .map((summary) => summary.trim())
          .filter(Boolean)
          .slice(0, 4);
      }
      case "testing": {
        const testingData = data as z.infer<typeof stageOutputSchemas.testing>;
        const executedChecks = testingData.checks
          .map((check) => `${check.name}:${check.status}`)
          .join(", ");
        return [
          executedChecks ? `Validation commands observed: ${executedChecks}` : "",
          testingData.failedChecks.length > 0
            ? `Common failure signatures: ${testingData.failedChecks.join(" | ")}`
            : "",
        ]
          .map((summary) => summary.trim())
          .filter(Boolean)
          .slice(0, 2);
      }
      case "review": {
        const reviewData = data as z.infer<typeof stageOutputSchemas.review>;
        return reviewData.findings.length > 0
          ? [
              `Review findings to watch: ${reviewData.findings.join(" | ")}`,
              `Review risk level: ${reviewData.riskLevel}`,
            ]
          : [];
      }
      case "documentation": {
        const documentationData = data as z.infer<typeof stageOutputSchemas.documentation>;
        return [
          documentationData.missingDocs.length > 0
            ? `Documentation gaps: ${documentationData.missingDocs.join(" | ")}`
            : "",
          documentationData.changedDocs.length > 0
            ? `Documentation touchpoints: ${documentationData.changedDocs.join(", ")}`
            : "",
        ]
          .map((summary) => summary.trim())
          .filter(Boolean)
          .slice(0, 2);
      }
      default:
        return [];
    }
  }

  private async executeTool(
    toolCall: GatewayToolCall,
    context: {
      agentRunId: string;
      task: DevelopmentTask;
      profile: RepositoryProfile;
      workspaceRoot: string;
    },
  ): Promise<{
    summary: string;
    artifactIds?: string[];
    metadata?: Record<string, unknown>;
  }> {
    const tool = getToolDefinition(toolCall.name);
    if (!tool) {
      throw new Error(`Unknown tool: ${toolCall.name}`);
    }

    const args = JSON.parse(toolCall.argumentsJson) as Record<string, unknown>;
    const store = getPlatformStore();
    const startedAt = Date.now();

    try {
      let result: {
        summary: string;
        artifactIds?: string[];
        metadata?: Record<string, unknown>;
      };

      switch (tool.name) {
        case "workspace.list": {
          const entries = listWorkspaceEntries(context.workspaceRoot, String(args.path ?? "."));
          result = { summary: JSON.stringify(entries.slice(0, 50)) };
          break;
        }
        case "workspace.readFile": {
          const content = readWorkspaceFile(context.workspaceRoot, String(args.path));
          result = { summary: content.slice(0, 2000) };
          break;
        }
        case "workspace.applyPatch": {
          const changedPaths = getPatchChangedPaths(String(args.patch));
          this.ensureProtectedPathWriteApproved(changedPaths, context);
          const patchResult = applyWorkspacePatch(context.workspaceRoot, String(args.patch));
          const diff = await getWorkspaceDiff(context.workspaceRoot);
          const diffArtifact = this.artifactStore.saveText(
            context.task.id,
            "workspace-diff",
            `Patch applied to ${patchResult.filesChanged.join(", ")}`,
            diff.diffText || "(no diff output)",
            "text/x-diff",
          );
          result = {
            summary: `Applied patch to ${patchResult.filesChanged.join(", ")}`,
            artifactIds: [diffArtifact.id],
          };
          break;
        }
        case "workspace.search": {
          const results = searchWorkspace(context.workspaceRoot, String(args.query));
          result = { summary: JSON.stringify(results.slice(0, 20)) };
          break;
        }
        case "workspace.writeFile": {
          this.ensureProtectedPathWriteApproved([String(args.path)], context);
          writeWorkspaceFile(context.workspaceRoot, String(args.path), String(args.content ?? ""));
          const diff = await getWorkspaceDiff(context.workspaceRoot);
          const diffArtifact = this.artifactStore.saveText(
            context.task.id,
            "workspace-write-diff",
            `Wrote ${String(args.path)}`,
            diff.diffText || "(no diff output)",
            "text/x-diff",
          );
          result = { summary: `Wrote ${String(args.path)}`, artifactIds: [diffArtifact.id] };
          break;
        }
        case "command.exec": {
          const command = String(args.command);
          const commandRisk = classifyCommandRisk(command);
          const commandApprovals = store.listApprovalRequests(context.task.id);
          const matchingApproval = commandApprovals.find(
            (approval) =>
              approval.actionType === "command.exec" &&
              approval.status === "approved" &&
              approval.reason.includes(command),
          );

          if (commandRisk.risk === "high" && !matchingApproval) {
            const pendingApproval = commandApprovals.find(
              (approval) =>
                approval.actionType === "command.exec" &&
                approval.status === "pending" &&
                approval.reason.includes(command),
            );

            if (!pendingApproval) {
              store.createApprovalRequest({
                developmentTaskId: context.task.id,
                actionType: "command.exec",
                reason: `High-risk command requires approval before execution: ${command}`,
                requestedByAgent: "Implementation Agent",
                impactedPaths: [],
              });
            }

            const latestTask = store.getTask(context.task.id);
            if (latestTask) {
              store.updateTask({
                ...latestTask,
                status: "awaiting-approval",
                updatedAt: new Date().toISOString(),
              });
            }

            throw new ReactLoopInterruptionError({
              kind: "approval",
              summary: `Approval required before executing high-risk command: ${command}`,
              decision: {
                pausedForApproval: true,
                actionType: "command.exec",
                command,
                reason: commandRisk.reason,
              },
            });
          }

          const commandResult = await runCommand(command, {
            cwd: context.workspaceRoot,
            timeoutMs:
              typeof args.timeoutMs === "number" && Number.isFinite(args.timeoutMs)
                ? args.timeoutMs
                : 120_000,
          });
          const stdoutArtifact = this.artifactStore.saveText(
            context.task.id,
            "command-stdout",
            `${commandResult.command} stdout`,
            commandResult.stdout || "(empty)",
          );
          const stderrArtifact = this.artifactStore.saveText(
            context.task.id,
            "command-stderr",
            `${commandResult.command} stderr`,
            commandResult.stderr || "(empty)",
          );
          result = {
            summary: `Command exited with ${commandResult.exitCode} in ${commandResult.durationMs}ms`,
            artifactIds: [stdoutArtifact.id, stderrArtifact.id],
            metadata: {
              command: commandResult.command,
              exitCode: commandResult.exitCode,
              durationMs: commandResult.durationMs,
              timedOut: commandResult.timedOut,
            },
          };
          break;
        }
        case "git.diff": {
          const diff = await getWorkspaceDiff(context.workspaceRoot, {
            baseRef: typeof args.baseRef === "string" ? args.baseRef : "HEAD",
            headRef: typeof args.headRef === "string" ? args.headRef : undefined,
            paths: Array.isArray(args.paths) ? args.paths.map((item) => String(item)) : undefined,
            unifiedLines:
              typeof args.unifiedLines === "number" && Number.isFinite(args.unifiedLines)
                ? args.unifiedLines
                : 3,
          });
          const diffArtifact = this.artifactStore.saveText(
            context.task.id,
            "git-diff",
            `Diff with ${diff.filesChanged} changed files`,
            diff.diffText || "(no diff output)",
            "text/x-diff",
          );
          result = {
            summary: `Diff shows ${diff.filesChanged} files, +${diff.insertions}/-${diff.deletions}`,
            artifactIds: [diffArtifact.id],
          };
          break;
        }
        case "git.checkoutBranch": {
          const branchResult = await checkoutWorkspaceBranch(
            context.workspaceRoot,
            String(args.branchName),
            typeof args.fromRef === "string" ? args.fromRef : "HEAD",
          );
          result = {
            summary: `Checked out ${branchResult.branchName} at ${branchResult.headSha}`,
          };
          break;
        }
        case "artifact.fetch": {
          const artifactId =
            typeof args.artifactId === "string" ? args.artifactId : undefined;
          const artifact = artifactId ? store.getArtifact(artifactId) : undefined;

          if (artifact) {
            result = {
              summary: JSON.stringify({
                artifactId: artifact.id,
                kind: artifact.kind,
                contentType: artifact.contentType,
                content: this.artifactStore.readText(artifact).slice(0, 2000),
              }),
            };
            break;
          }

          result = { summary: JSON.stringify(store.listArtifacts(context.task.id)) };
          break;
        }
        case "memory.search": {
          const query = String(args.query ?? "");
          const scope = String(args.scope ?? "repository");
          const taskRecords =
            scope === "repository"
              ? []
              : this.memorySystem.searchTaskMemory(context.task.id, query);
          const repositoryRecords =
            scope === "task" || !context.profile.memoryPolicy.allowCrossTaskRecall
              ? []
              : this.memorySystem.searchRepositoryMemory(context.profile.id, query);
          const records = [...taskRecords, ...repositoryRecords].slice(0, 12);
          result = { summary: JSON.stringify(records) };
          break;
        }
        case "control.requestApproval": {
          const approval = store.createApprovalRequest({
            developmentTaskId: context.task.id,
            actionType: String(args.actionType),
            reason: String(args.reason),
            requestedByAgent: "agent-runtime",
            impactedPaths: Array.isArray(args.impactedPaths)
              ? args.impactedPaths.map((item) => String(item))
              : [],
          });
          result = { summary: `Approval requested: ${approval.id}` };
          break;
        }
        case "control.requestHumanHandoff": {
          const handoff = store.createHandoffRequest({
            developmentTaskId: context.task.id,
            handoffType: String(args.handoffType),
            reason: String(args.reason),
            questions: Array.isArray(args.questions)
              ? args.questions.map((item) => String(item))
              : [],
            requestedByAgent: "agent-runtime",
          });
          const latestTask = store.getTask(context.task.id);
          if (latestTask) {
            store.updateTask({
              ...latestTask,
              status: "awaiting-human",
              updatedAt: new Date().toISOString(),
            });
          }
          result = { summary: `Human handoff requested: ${handoff.id}` };
          break;
        }
        case "github.createComment": {
          const commentResult = await this.githubAdapter.createComment({
            owner: String(args.owner ?? context.profile.owner),
            repo: String(args.repo ?? context.profile.repo),
            targetNumber: Number(args.targetNumber),
            body: String(args.body ?? ""),
          });
          result = { summary: `Created GitHub comment at ${commentResult.url}` };
          break;
        }
        case "github.createPullRequest": {
          const prResult = await this.githubAdapter.createPullRequest({
            owner: String(args.owner ?? context.profile.owner),
            repo: String(args.repo ?? context.profile.repo),
            base: String(args.base ?? context.profile.defaultBranch),
            head: String(args.head),
            title: String(args.title),
            body: String(args.body),
          });
          result = {
            summary: `Created pull request #${prResult.pullRequestNumber} at ${prResult.url}`,
          };
          break;
        }
        case "github.pushBranch": {
          const branchName = String(args.branchName);
          const pushResult = await runCommand(`git push origin ${branchName}`, {
            cwd: context.workspaceRoot,
            timeoutMs: 120_000,
          }).catch(() => null);

          if (!pushResult || pushResult.exitCode !== 0) {
            result = {
              summary: `Push for ${branchName} requires a configured remote or manual handling.`,
            };
            break;
          }

          result = {
            summary: `Pushed ${branchName} to origin.`,
          };
          break;
        }
        default:
          result = { summary: `Tool ${tool.name} is not yet implemented in the runtime.` };
          break;
      }

      store.saveToolInvocation({
        agentRunId: context.agentRunId,
        toolName: tool.name,
        toolCallId: toolCall.id,
        sideEffectClass: tool.sideEffect,
        inputJson: args,
        status: "success",
        outputArtifactIds: result.artifactIds ?? [],
        durationMs: Date.now() - startedAt,
      });

      return result;
    } catch (error) {
      store.saveToolInvocation({
        agentRunId: context.agentRunId,
        toolName: tool.name,
        toolCallId: toolCall.id,
        sideEffectClass: tool.sideEffect,
        inputJson: args,
        status: "failed",
        outputArtifactIds: [],
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }
  }

  private shouldUseProfileDrivenTesting(workspaceRoot: string): boolean {
    return [
      "package.json",
      "pnpm-workspace.yaml",
      "pyproject.toml",
      "Cargo.toml",
      "go.mod",
    ].some((fileName) => existsSync(join(workspaceRoot, fileName)));
  }

  private async executeProfileDrivenTestingStage(context: {
    agentRunId: string;
    task: DevelopmentTask;
    profile: RepositoryProfile;
    workspaceRoot: string;
  }): Promise<StageLoopResult> {
    const validationPlan = this.buildValidationPlan(context.profile);
    const checks: Array<{ name: string; status: "pass" | "fail" | "skipped" }> = [];
    const failedChecks: string[] = [];
    const evidenceArtifacts: string[] = [];
    const toolCalls: GatewayToolCall[] = [];
    const toolArtifactIds: string[] = [];

    for (const step of validationPlan) {
      if (!step.command) {
        checks.push({
          name: step.name,
          status: "skipped",
        });
        failedChecks.push(`No repository profile command is mapped for required check: ${step.name}`);
        continue;
      }

      const toolCall: GatewayToolCall = {
        id: createId("toolcall"),
        name: "command.exec",
        argumentsJson: JSON.stringify({
          command: step.command,
          cwd: ".",
          timeoutMs: 120_000,
          expectedSideEffect: "read",
        }),
      };
      toolCalls.push(toolCall);
      const toolResult = await this.executeTool(toolCall, context);
      const exitCode =
        typeof toolResult.metadata?.exitCode === "number"
          ? toolResult.metadata.exitCode
          : 1;
      const status = exitCode === 0 ? "pass" : "fail";

      checks.push({
        name: step.name,
        status,
      });
      toolArtifactIds.push(...(toolResult.artifactIds ?? []));
      evidenceArtifacts.push(...(toolResult.artifactIds ?? []));

      if (status === "fail") {
        failedChecks.push(`${step.name} failed with exit code ${exitCode}`);
        if (step.kind === "install") {
          break;
        }
      }
    }

    return {
      data: {
        result: failedChecks.length > 0 ? "fail" : "pass",
        checks,
        failedChecks,
        evidenceArtifacts,
      },
      toolCalls,
      toolArtifactIds,
      rawResponses: [] as GatewayResponse[],
    };
  }

  private buildValidationPlan(profile: RepositoryProfile): Array<{
    name: string;
    command: string | null;
    kind: "install" | "check";
  }> {
    const plan: Array<{ name: string; command: string | null; kind: "install" | "check" }> = [];
    const installCommand = profile.installCommand.trim();
    if (installCommand.length > 0) {
      plan.push({
        name: "install",
        command: installCommand,
        kind: "install",
      });
    }

    const requiredChecks = profile.requiredChecks.length > 0 ? profile.requiredChecks : ["unit-tests"];
    for (const requiredCheck of requiredChecks) {
      plan.push({
        name: requiredCheck,
        command: this.getValidationCommand(profile, requiredCheck),
        kind: "check",
      });
    }

    return plan;
  }

  private getValidationCommand(
    profile: RepositoryProfile,
    requiredCheck: string,
  ): string | null {
    const normalized = requiredCheck.trim().toLowerCase();

    if (normalized === "lint") {
      return profile.lintCommand;
    }

    if (
      normalized === "unit-tests" ||
      normalized === "test" ||
      normalized === "tests" ||
      normalized.includes("test")
    ) {
      return profile.testCommand;
    }

    if (normalized === "build") {
      return profile.buildCommand;
    }

    return null;
  }

  private ensureProtectedPathWriteApproved(
    changedPaths: string[],
    context: {
      agentRunId: string;
      task: DevelopmentTask;
      profile: RepositoryProfile;
      workspaceRoot: string;
    },
  ): void {
    if (
      !context.profile.approvalPolicy.requireApprovalForWorkflowChanges ||
      !requiresProtectedPathApproval(context.profile, changedPaths)
    ) {
      return;
    }

    const store = getPlatformStore();
    const hasApproval = store.listApprovalRequests(context.task.id).some(
      (approval) =>
        approval.actionType === "protected-path-write" &&
        approval.status === "approved",
    );

    if (hasApproval) {
      return;
    }

    store.createApprovalRequest({
      developmentTaskId: context.task.id,
      actionType: "protected-path-write",
      reason: "Protected paths require approval before workspace mutations are applied.",
      requestedByAgent: "Implementation Agent",
      impactedPaths: changedPaths,
    });

    const latestTask = store.getTask(context.task.id);
    if (latestTask) {
      store.updateTask({
        ...latestTask,
        status: "awaiting-approval",
        updatedAt: new Date().toISOString(),
      });
    }

    throw new ReactLoopInterruptionError({
      kind: "approval",
      summary: `Approval required before modifying protected paths: ${changedPaths.join(", ")}`,
      decision: {
        pausedForApproval: true,
        actionType: "protected-path-write",
        impactedPaths: changedPaths,
      },
    });
  }
}
