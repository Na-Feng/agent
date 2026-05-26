import { randomUUID } from "node:crypto";
import { z } from "zod";

export const taskStatusSchema = z.enum([
  "draft",
  "queued",
  "clarifying",
  "researching",
  "planning",
  "implementing",
  "testing",
  "reviewing",
  "awaiting-approval",
  "awaiting-human",
  "pr-ready",
  "completed",
  "blocked",
  "failed",
  "cancelled",
]);

export const coreStageSchema = z.enum([
  "clarification",
  "research",
  "planning",
  "implementation",
  "testing",
  "review",
  "pr",
]);

export const optionalStageSchema = z.enum([
  "security",
  "performance",
  "documentation",
]);

export const stageSchema = z.union([coreStageSchema, optionalStageSchema]);

export const stageStatusSchema = z.enum([
  "pending",
  "in_progress",
  "completed",
  "failed",
  "blocked",
  "cancelled",
]);

export const modelProviderSchema = z.enum(["openai", "anthropic"]);

export const sideEffectClassSchema = z.enum([
  "read",
  "local-write",
  "local-exec",
  "git-state",
  "external-write",
  "control-plane",
]);

export const approvalPolicySchema = z.object({
  autoApproveLocalWrites: z.boolean().default(true),
  requireApprovalForPush: z.boolean().default(true),
  requireApprovalForPullRequest: z.boolean().default(true),
  requireApprovalForWorkflowChanges: z.boolean().default(true),
});

export const toolPolicySchema = z.object({
  allowReadTools: z.boolean().default(true),
  allowLocalWriteTools: z.boolean().default(true),
  allowCommandExec: z.boolean().default(true),
  requireApprovalForGithubWrite: z.boolean().default(true),
});

export const contextPolicySchema = z.object({
  maxInputTokens: z.number().int().positive().default(24000),
  maxFilesPerStage: z.number().int().positive().default(24),
  summarizeLargeDiffs: z.boolean().default(true),
});

export const memoryPolicySchema = z.object({
  enableRepositoryMemory: z.boolean().default(true),
  allowCrossTaskRecall: z.boolean().default(true),
});

export const reactBudgetSchema = z.object({
  defaultMaxSteps: z.number().int().positive().default(8),
  implementationMaxSteps: z.number().int().positive().default(14),
});

export const stageModelSchema = z.object({
  provider: modelProviderSchema,
  model: z.string().min(1),
});

export const stageModelPolicySchema = z.object({
  clarification: stageModelSchema,
  research: stageModelSchema,
  planning: stageModelSchema,
  implementation: stageModelSchema,
  testing: stageModelSchema,
  review: stageModelSchema,
  pr: stageModelSchema,
});

export const repositoryProfileSchema = z.object({
  id: z.string().min(1),
  provider: z.literal("github"),
  owner: z.string().min(1),
  repo: z.string().min(1),
  defaultBranch: z.string().min(1).default("main"),
  packageManager: z.enum(["pnpm", "npm", "yarn", "bun"]).default("pnpm"),
  installCommand: z.string().min(1).default("pnpm install --frozen-lockfile"),
  lintCommand: z.string().min(1).default("pnpm lint"),
  testCommand: z.string().min(1).default("pnpm test"),
  buildCommand: z.string().min(1).default("pnpm build"),
  requiredChecks: z.array(z.string()).default(["lint", "unit-tests"]),
  approvalPolicy: approvalPolicySchema.default({
    autoApproveLocalWrites: true,
    requireApprovalForPush: true,
    requireApprovalForPullRequest: true,
    requireApprovalForWorkflowChanges: true,
  }),
  toolPolicy: toolPolicySchema.default({
    allowReadTools: true,
    allowLocalWriteTools: true,
    allowCommandExec: true,
    requireApprovalForGithubWrite: true,
  }),
  contextPolicy: contextPolicySchema.default({
    maxInputTokens: 24000,
    maxFilesPerStage: 24,
    summarizeLargeDiffs: true,
  }),
  memoryPolicy: memoryPolicySchema.default({
    enableRepositoryMemory: true,
    allowCrossTaskRecall: true,
  }),
  reactBudget: reactBudgetSchema.default({
    defaultMaxSteps: 8,
    implementationMaxSteps: 14,
  }),
  optionalAgents: z.array(optionalStageSchema).default([]),
  protectedPaths: z.array(z.string()).default([]),
  llmPolicy: stageModelPolicySchema,
  sourcePath: z.string().min(1).optional(),
  updatedAt: z.string().datetime().optional(),
});

export const createRepositoryProfileInputSchema = repositoryProfileSchema.omit({
  updatedAt: true,
});

export const developmentTaskInputSchema = z.object({
  title: z.string().min(3),
  objective: z.string().min(10),
  acceptanceCriteria: z.array(z.string().min(3)).min(1),
  repositoryProfileId: z.string().min(1),
  targetBranch: z.string().min(1).default("main"),
  riskNotes: z.array(z.string()).default([]),
});

export const developmentTaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(3),
  objective: z.string().min(10),
  acceptanceCriteria: z.array(z.string()),
  repositoryProfileId: z.string().min(1),
  repositoryProfileSnapshot: repositoryProfileSchema,
  targetBranch: z.string().min(1),
  riskNotes: z.array(z.string()).default([]),
  status: taskStatusSchema,
  priority: z.enum(["low", "medium", "high"]).default("medium"),
  currentStage: stageSchema.optional(),
  createdBy: z.string().min(1).default("system"),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable().default(null),
});

export const taskStageRunSchema = z.object({
  id: z.string().min(1),
  developmentTaskId: z.string().min(1),
  stageName: stageSchema,
  attemptNumber: z.number().int().positive(),
  agentName: z.string().min(1),
  status: stageStatusSchema,
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().nullable().default(null),
  inputArtifactIds: z.array(z.string()).default([]),
  outputArtifactIds: z.array(z.string()).default([]),
  summary: z.string().default(""),
});

export const artifactSchema = z.object({
  id: z.string().min(1),
  developmentTaskId: z.string().min(1),
  kind: z.string().min(1),
  storageKey: z.string().min(1),
  contentType: z.string().min(1),
  summary: z.string().default(""),
  createdAt: z.string().datetime(),
});

export const executionPlanSchema = z.object({
  id: z.string().min(1),
  developmentTaskId: z.string().min(1),
  planVersion: z.number().int().positive(),
  sourceStageRunId: z.string().min(1),
  summary: z.string().min(1),
  changePlan: z.array(z.string()).default([]),
  testPlan: z.array(z.string()).default([]),
  assumptions: z.array(z.string()).default([]),
  openRisks: z.array(z.string()).default([]),
  recommendedOptionalAgents: z.array(optionalStageSchema).default([]),
  status: z.enum(["draft", "accepted", "superseded"]).default("accepted"),
  createdAt: z.string().datetime(),
});

export const memoryRecordSchema = z.object({
  id: z.string().min(1),
  scope: z.enum(["task", "repository"]),
  repositoryProfileId: z.string().nullable().default(null),
  developmentTaskId: z.string().nullable().default(null),
  sourceArtifactId: z.string().nullable().default(null),
  summary: z.string().min(1),
  freshnessRef: z.string().nullable().default(null),
  lastUsedAt: z.string().datetime().nullable().default(null),
  createdAt: z.string().datetime(),
});

export const contextPacketSchema = z.object({
  objective: z.string().min(1),
  relevantFiles: z.array(z.string()).default([]),
  artifactRefs: z.array(z.string()).default([]),
  memoryRefs: z.array(z.string()).default([]),
  tokenBudget: z.number().int().positive(),
  summary: z.string().default(""),
});

export const approvalRequestSchema = z.object({
  id: z.string().min(1),
  developmentTaskId: z.string().min(1),
  actionType: z.string().min(1),
  reason: z.string().min(1),
  requestedByAgent: z.string().min(1),
  impactedPaths: z.array(z.string()).default([]),
  status: z.enum(["pending", "approved", "rejected"]).default("pending"),
  approvedBy: z.string().nullable().default(null),
  approvedAt: z.string().datetime().nullable().default(null),
  createdAt: z.string().datetime(),
});

export const handoffRequestSchema = z.object({
  id: z.string().min(1),
  developmentTaskId: z.string().min(1),
  handoffType: z.string().min(1),
  reason: z.string().min(1),
  questions: z.array(z.string()).default([]),
  requestedByAgent: z.string().min(1),
  status: z.enum(["pending", "resolved", "declined"]).default("pending"),
  response: z.string().nullable().default(null),
  respondedBy: z.string().nullable().default(null),
  respondedAt: z.string().datetime().nullable().default(null),
  createdAt: z.string().datetime(),
});

export const pullRequestCandidateSchema = z.object({
  id: z.string().min(1),
  developmentTaskId: z.string().min(1),
  branchName: z.string().min(1),
  prTitle: z.string().min(1),
  prBody: z.string().min(1),
  riskSummary: z.string().min(1),
  testSummary: z.string().min(1),
  diffArtifactId: z.string().min(1),
  publishStatus: z.enum(["draft", "published", "mock-published"]).default("draft"),
  pullRequestNumber: z.number().int().nullable().default(null),
  pullRequestUrl: z.string().nullable().default(null),
  pullRequestState: z.string().nullable().default(null),
  latestCheckName: z.string().nullable().default(null),
  latestCheckStatus: z.string().nullable().default(null),
  latestCheckConclusion: z.string().nullable().default(null),
  lastWebhookEventAt: z.string().datetime().nullable().default(null),
  publishedAt: z.string().datetime().nullable().default(null),
  createdAt: z.string().datetime(),
});

export const agentRunSchema = z.object({
  id: z.string().min(1),
  taskStageRunId: z.string().min(1),
  modelProvider: modelProviderSchema,
  modelName: z.string().min(1),
  promptVersion: z.string().min(1),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  stopReason: z.string().min(1),
  latencyMs: z.number().int().nonnegative(),
  decisionJson: z.record(z.string(), z.unknown()),
  contextSnapshotId: z.string().nullable().default(null),
  reactStepCount: z.number().int().nonnegative(),
  stdoutArtifactId: z.string().nullable().default(null),
  stderrArtifactId: z.string().nullable().default(null),
  createdAt: z.string().datetime(),
});

export const toolInvocationSchema = z.object({
  id: z.string().min(1),
  agentRunId: z.string().min(1),
  toolName: z.string().min(1),
  toolCallId: z.string().min(1),
  sideEffectClass: sideEffectClassSchema,
  inputJson: z.record(z.string(), z.unknown()),
  status: z.enum(["success", "failed"]),
  outputArtifactIds: z.array(z.string()).default([]),
  durationMs: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
});

export const contextSnapshotSchema = z.object({
  id: z.string().min(1),
  agentRunId: z.string().min(1),
  stageName: stageSchema,
  budgetTokens: z.number().int().positive(),
  sourceManifestJson: z.record(z.string(), z.unknown()),
  summaryArtifactId: z.string().nullable().default(null),
  createdAt: z.string().datetime(),
});

export const taskEventSchema = z.object({
  id: z.string().min(1),
  developmentTaskId: z.string().min(1),
  eventType: z.string().min(1),
  actorType: z.enum(["system", "user", "worker", "agent"]),
  actorId: z.string().min(1),
  payload: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.string().datetime(),
});

export const toolDefinitionSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  sideEffect: sideEffectClassSchema,
  requiresApproval: z.boolean().default(false),
  defaultEnabled: z.boolean().default(true),
  allowedAgents: z.array(z.string()).default([]),
  retryPolicy: z.enum(["none", "transient-once", "bounded-three", "manual-only"]),
  inputSchema: z.record(z.string(), z.unknown()).default({}),
});

export const gatewayMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.string(),
  toolCallId: z.string().optional(),
  toolName: z.string().optional(),
});

export const gatewayToolSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  inputSchema: z.record(z.string(), z.unknown()),
  requiresApproval: z.boolean().default(false),
});

export const gatewayRequestSchema = z.object({
  provider: modelProviderSchema,
  model: z.string().min(1),
  messages: z.array(gatewayMessageSchema),
  tools: z.array(gatewayToolSchema).optional(),
  toolChoice: z.union([
    z.literal("auto"),
    z.literal("none"),
    z.object({ name: z.string().min(1) }),
  ]),
  responseMode: z.union([
    z.object({ type: z.literal("text") }),
    z.object({
      type: z.literal("json"),
      schemaName: z.string().min(1),
      jsonSchema: z.record(z.string(), z.unknown()),
    }),
  ]),
  temperature: z.number().min(0).max(2).optional(),
  maxInputTokens: z.number().int().positive().optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  stream: z.boolean().default(false),
  metadata: z
    .object({
      taskId: z.string().min(1),
      stageName: stageSchema,
      agentName: z.string().min(1),
    })
    .optional(),
});

export const gatewayToolCallSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  argumentsJson: z.string().min(1),
});

export const gatewayResponseSchema = z.object({
  provider: modelProviderSchema,
  model: z.string().min(1),
  text: z.string().optional(),
  toolCalls: z.array(gatewayToolCallSchema).optional(),
  stopReason: z.enum([
    "completed",
    "tool_call",
    "max_tokens",
    "refusal",
    "error",
  ]),
  usage: z.object({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
  }),
  providerRequestId: z.string().optional(),
  rawArtifactId: z.string().optional(),
});

export const agentStageDecisionSchema = z.object({
  status: z.enum(["success", "error"]),
  summary: z.string().min(1),
  decision: z.record(z.string(), z.unknown()),
  artifacts: z.array(z.string()).default([]),
  toolCalls: z.array(z.string()).default([]),
  memoryWrites: z.array(z.string()).default([]),
  nextAction: z.enum(["continue", "handoff", "approval", "fail"]).default("continue"),
});

export type TaskStatus = z.infer<typeof taskStatusSchema>;
export type CoreStage = z.infer<typeof coreStageSchema>;
export type OptionalStage = z.infer<typeof optionalStageSchema>;
export type StageName = z.infer<typeof stageSchema>;
export type StageStatus = z.infer<typeof stageStatusSchema>;
export type ModelProvider = z.infer<typeof modelProviderSchema>;
export type RepositoryProfile = z.infer<typeof repositoryProfileSchema>;
export type CreateRepositoryProfileInput = z.infer<typeof createRepositoryProfileInputSchema>;
export type DevelopmentTaskInput = z.infer<typeof developmentTaskInputSchema>;
export type DevelopmentTask = z.infer<typeof developmentTaskSchema>;
export type TaskStageRun = z.infer<typeof taskStageRunSchema>;
export type Artifact = z.infer<typeof artifactSchema>;
export type ExecutionPlan = z.infer<typeof executionPlanSchema>;
export type MemoryRecord = z.infer<typeof memoryRecordSchema>;
export type ContextPacket = z.infer<typeof contextPacketSchema>;
export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;
export type HandoffRequest = z.infer<typeof handoffRequestSchema>;
export type PullRequestCandidate = z.infer<typeof pullRequestCandidateSchema>;
export type AgentRun = z.infer<typeof agentRunSchema>;
export type ToolInvocation = z.infer<typeof toolInvocationSchema>;
export type ContextSnapshotRecord = z.infer<typeof contextSnapshotSchema>;
export type TaskEvent = z.infer<typeof taskEventSchema>;
export type ToolDefinition = z.infer<typeof toolDefinitionSchema>;
export type GatewayMessage = z.infer<typeof gatewayMessageSchema>;
export type GatewayTool = z.infer<typeof gatewayToolSchema>;
export type GatewayRequest = z.infer<typeof gatewayRequestSchema>;
export type GatewayToolCall = z.infer<typeof gatewayToolCallSchema>;
export type GatewayResponse = z.infer<typeof gatewayResponseSchema>;
export type AgentStageDecision = z.infer<typeof agentStageDecisionSchema>;
export type StageModelPolicy = z.infer<typeof stageModelPolicySchema>;

export function createId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export const stageToStatus: Record<CoreStage, TaskStatus> = {
  clarification: "clarifying",
  research: "researching",
  planning: "planning",
  implementation: "implementing",
  testing: "testing",
  review: "reviewing",
  pr: "pr-ready",
};

export const corePipeline: CoreStage[] = [
  "clarification",
  "research",
  "planning",
  "implementation",
  "testing",
  "review",
  "pr",
];
