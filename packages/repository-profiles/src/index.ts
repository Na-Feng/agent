import {
  type CreateRepositoryProfileInput,
  type RepositoryProfile,
  createRepositoryProfileInputSchema,
  nowIso,
} from "@agent/contracts";

export function normalizeRepositoryProfile(
  input: CreateRepositoryProfileInput,
): RepositoryProfile {
  const parsed = createRepositoryProfileInputSchema.parse(input);

  return {
    ...parsed,
    updatedAt: nowIso(),
  };
}

export function createDemoRepositoryProfile(): RepositoryProfile {
  return normalizeRepositoryProfile({
    id: "demo-storefront",
    provider: "github",
    owner: "acme",
    repo: "storefront",
    defaultBranch: "main",
    packageManager: "pnpm",
    installCommand: "pnpm install --frozen-lockfile",
    lintCommand: "pnpm lint",
    testCommand: "pnpm test",
    buildCommand: "pnpm build",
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
    protectedPaths: [".github/workflows/**", "infra/prod/**"],
    llmPolicy: {
      clarification: { provider: "openai", model: "gpt-4.1-mini" },
      research: { provider: "openai", model: "gpt-4.1-mini" },
      planning: { provider: "openai", model: "gpt-4.1" },
      implementation: { provider: "openai", model: "gpt-4.1" },
      testing: { provider: "openai", model: "gpt-4.1-mini" },
      review: { provider: "anthropic", model: "claude-sonnet-4-20250514" },
      pr: { provider: "openai", model: "gpt-4.1-mini" },
    },
  });
}
