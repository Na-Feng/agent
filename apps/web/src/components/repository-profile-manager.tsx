"use client";

import { startTransition, useMemo, useState } from "react";
import { Button, Card } from "@heroui/react";
import type {
  CreateRepositoryProfileInput,
  RepositoryProfile,
} from "@agent/contracts";
import { useRouter } from "next/navigation";
import {
  saveRepositoryProfile,
  validateRepositoryProfile,
  type RepositoryProfileValidationResponse,
} from "../lib/api";

type RepositoryProfileManagerProps = {
  repositoryProfiles: RepositoryProfile[];
};

const stageModelFields: Array<{
  key: keyof CreateRepositoryProfileInput["llmPolicy"];
  label: string;
}> = [
  { key: "clarification", label: "Clarification" },
  { key: "research", label: "Research" },
  { key: "planning", label: "Planning" },
  { key: "implementation", label: "Implementation" },
  { key: "testing", label: "Testing" },
  { key: "review", label: "Review" },
  { key: "pr", label: "PR" },
];

function createBlankProfile(): CreateRepositoryProfileInput {
  return {
    id: "",
    provider: "github",
    owner: "",
    repo: "",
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
  };
}

export function RepositoryProfileManager({
  repositoryProfiles,
}: RepositoryProfileManagerProps) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(
    repositoryProfiles[0]?.id ?? null,
  );
  const selectedProfile = useMemo(
    () => repositoryProfiles.find((profile) => profile.id === selectedId) ?? null,
    [repositoryProfiles, selectedId],
  );
  const [draft, setDraft] = useState<CreateRepositoryProfileInput>(
    selectedProfile ? { ...selectedProfile } : createBlankProfile(),
  );
  const [message, setMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [validationResult, setValidationResult] =
    useState<RepositoryProfileValidationResponse | null>(null);

  function loadProfile(profile: RepositoryProfile | null): void {
    setSelectedId(profile?.id ?? null);
    setDraft(profile ? { ...profile } : createBlankProfile());
    setMessage(null);
    setValidationResult(null);
  }

  function parsePositiveInteger(
    value: string,
    fallback: number,
  ): number {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  function updateStageModel(
    stage: keyof CreateRepositoryProfileInput["llmPolicy"],
    field: "provider" | "model",
    value: string,
  ): void {
    setDraft((current) => ({
      ...current,
      llmPolicy: {
        ...current.llmPolicy,
        [stage]: {
          ...current.llmPolicy[stage],
          [field]: value,
        },
      },
    }));
  }

  async function submit(): Promise<void> {
    setIsSaving(true);
    setMessage(null);

    try {
      await saveRepositoryProfile(draft, selectedProfile?.id);
      setMessage(selectedProfile ? "Repository profile updated." : "Repository profile created.");
      startTransition(() => {
        router.refresh();
      });
    } catch (caughtError) {
      setMessage(caughtError instanceof Error ? caughtError.message : "Failed to save profile.");
    } finally {
      setIsSaving(false);
    }
  }

  async function validate(): Promise<void> {
    setIsValidating(true);
    setMessage(null);

    try {
      const result = await validateRepositoryProfile(draft);
      setValidationResult(result);
      setMessage(result.ok ? "Validation passed." : "Validation reported issues.");
    } catch (caughtError) {
      setMessage(caughtError instanceof Error ? caughtError.message : "Validation failed.");
      setValidationResult(null);
    } finally {
      setIsValidating(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
      <Card className="border border-white/10 bg-slate-950/40">
        <Card.Header className="flex items-center justify-between">
          <div>
            <p className="text-xs uppercase tracking-[0.24em] text-cyan-200/70">
              Repository Profiles
            </p>
            <h3 className="font-[family-name:var(--font-space)] text-xl text-white">
              Managed repositories
            </h3>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onPress={() => loadProfile(null)}
          >
            New Profile
          </Button>
        </Card.Header>
        <Card.Content className="grid gap-3">
          {repositoryProfiles.map((profile) => (
            <button
              type="button"
              key={profile.id}
              onClick={() => loadProfile(profile)}
              className={`rounded-2xl border px-4 py-4 text-left transition ${
                selectedId === profile.id
                  ? "border-amber-300/50 bg-amber-300/10"
                  : "border-white/10 bg-black/25 hover:bg-black/35"
              }`}
            >
              <p className="font-medium text-white">{profile.owner}/{profile.repo}</p>
              <p className="mt-1 text-sm text-slate-300/70">{profile.id}</p>
            </button>
          ))}
        </Card.Content>
      </Card>

      <Card className="border border-white/10 bg-white/6 backdrop-blur-xl">
        <Card.Header className="flex flex-col items-start gap-2">
          <p className="text-xs uppercase tracking-[0.24em] text-amber-200/70">
            {selectedProfile ? "Edit Profile" : "Create Profile"}
          </p>
          <h3 className="font-[family-name:var(--font-space)] text-2xl text-white">
            Repository policy and execution config
          </h3>
        </Card.Header>
        <Card.Content className="grid gap-4">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Profile ID</span>
              <input
                className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.id}
                onChange={(event) => setDraft((current) => ({ ...current, id: event.target.value }))}
                disabled={Boolean(selectedProfile)}
              />
            </label>
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Source Path</span>
              <input
                className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.sourcePath ?? ""}
                onChange={(event) => setDraft((current) => ({ ...current, sourcePath: event.target.value || undefined }))}
              />
            </label>
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Owner</span>
              <input
                className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.owner}
                onChange={(event) => setDraft((current) => ({ ...current, owner: event.target.value }))}
              />
            </label>
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Repo</span>
              <input
                className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.repo}
                onChange={(event) => setDraft((current) => ({ ...current, repo: event.target.value }))}
              />
            </label>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Default Branch</span>
              <input
                className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.defaultBranch}
                onChange={(event) => setDraft((current) => ({ ...current, defaultBranch: event.target.value }))}
              />
            </label>
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Package Manager</span>
              <select
                className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.packageManager}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    packageManager: event.target.value as CreateRepositoryProfileInput["packageManager"],
                  }))
                }
              >
                <option value="pnpm">pnpm</option>
                <option value="npm">npm</option>
                <option value="yarn">yarn</option>
                <option value="bun">bun</option>
              </select>
            </label>
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Install Command</span>
              <input
                className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.installCommand}
                onChange={(event) => setDraft((current) => ({ ...current, installCommand: event.target.value }))}
              />
            </label>
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Lint Command</span>
              <input
                className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.lintCommand}
                onChange={(event) => setDraft((current) => ({ ...current, lintCommand: event.target.value }))}
              />
            </label>
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Test Command</span>
              <input
                className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.testCommand}
                onChange={(event) => setDraft((current) => ({ ...current, testCommand: event.target.value }))}
              />
            </label>
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Build Command</span>
              <input
                className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.buildCommand}
                onChange={(event) => setDraft((current) => ({ ...current, buildCommand: event.target.value }))}
              />
            </label>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Required Checks</span>
              <textarea
                className="min-h-28 rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.requiredChecks.join("\n")}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    requiredChecks: event.target.value
                      .split("\n")
                      .map((line) => line.trim())
                      .filter(Boolean),
                  }))
                }
              />
            </label>
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Optional Agents</span>
              <textarea
                className="min-h-28 rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.optionalAgents.join("\n")}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    optionalAgents: event.target.value
                      .split("\n")
                      .map((line) => line.trim())
                      .filter(Boolean) as CreateRepositoryProfileInput["optionalAgents"],
                  }))
                }
              />
            </label>
            <label className="grid gap-2 text-sm text-slate-200">
              <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">Protected Paths</span>
              <textarea
                className="min-h-28 rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                value={draft.protectedPaths.join("\n")}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    protectedPaths: event.target.value
                      .split("\n")
                      .map((line) => line.trim())
                      .filter(Boolean),
                  }))
                }
              />
            </label>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-white/10 bg-slate-950/35 p-4">
              <p className="text-xs uppercase tracking-[0.24em] text-cyan-200/70">
                Approval Policy
              </p>
              <div className="mt-4 grid gap-3">
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.approvalPolicy.autoApproveLocalWrites}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        approvalPolicy: {
                          ...current.approvalPolicy,
                          autoApproveLocalWrites: event.target.checked,
                        },
                      }))
                    }
                  />
                  <span>Auto-approve local writes</span>
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.approvalPolicy.requireApprovalForPush}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        approvalPolicy: {
                          ...current.approvalPolicy,
                          requireApprovalForPush: event.target.checked,
                        },
                      }))
                    }
                  />
                  <span>Require approval for branch push</span>
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.approvalPolicy.requireApprovalForPullRequest}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        approvalPolicy: {
                          ...current.approvalPolicy,
                          requireApprovalForPullRequest: event.target.checked,
                        },
                      }))
                    }
                  />
                  <span>Require approval for pull requests</span>
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.approvalPolicy.requireApprovalForWorkflowChanges}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        approvalPolicy: {
                          ...current.approvalPolicy,
                          requireApprovalForWorkflowChanges: event.target.checked,
                        },
                      }))
                    }
                  />
                  <span>Require approval for workflow changes</span>
                </label>
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-950/35 p-4">
              <p className="text-xs uppercase tracking-[0.24em] text-cyan-200/70">
                Tool Policy
              </p>
              <div className="mt-4 grid gap-3">
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.toolPolicy.allowReadTools}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        toolPolicy: {
                          ...current.toolPolicy,
                          allowReadTools: event.target.checked,
                        },
                      }))
                    }
                  />
                  <span>Allow read tools</span>
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.toolPolicy.allowLocalWriteTools}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        toolPolicy: {
                          ...current.toolPolicy,
                          allowLocalWriteTools: event.target.checked,
                        },
                      }))
                    }
                  />
                  <span>Allow local write tools</span>
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.toolPolicy.allowCommandExec}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        toolPolicy: {
                          ...current.toolPolicy,
                          allowCommandExec: event.target.checked,
                        },
                      }))
                    }
                  />
                  <span>Allow command execution</span>
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.toolPolicy.requireApprovalForGithubWrite}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        toolPolicy: {
                          ...current.toolPolicy,
                          requireApprovalForGithubWrite: event.target.checked,
                        },
                      }))
                    }
                  />
                  <span>Require approval for GitHub writes</span>
                </label>
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-white/10 bg-slate-950/35 p-4">
              <p className="text-xs uppercase tracking-[0.24em] text-cyan-200/70">
                Context Policy
              </p>
              <div className="mt-4 grid gap-3">
                <label className="grid gap-2 text-sm text-slate-200">
                  <span className="text-xs uppercase tracking-[0.18em] text-slate-300/60">Max Input Tokens</span>
                  <input
                    type="number"
                    className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                    value={draft.contextPolicy.maxInputTokens}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        contextPolicy: {
                          ...current.contextPolicy,
                          maxInputTokens: parsePositiveInteger(
                            event.target.value,
                            current.contextPolicy.maxInputTokens,
                          ),
                        },
                      }))
                    }
                  />
                </label>
                <label className="grid gap-2 text-sm text-slate-200">
                  <span className="text-xs uppercase tracking-[0.18em] text-slate-300/60">Max Files Per Stage</span>
                  <input
                    type="number"
                    className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                    value={draft.contextPolicy.maxFilesPerStage}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        contextPolicy: {
                          ...current.contextPolicy,
                          maxFilesPerStage: parsePositiveInteger(
                            event.target.value,
                            current.contextPolicy.maxFilesPerStage,
                          ),
                        },
                      }))
                    }
                  />
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.contextPolicy.summarizeLargeDiffs}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        contextPolicy: {
                          ...current.contextPolicy,
                          summarizeLargeDiffs: event.target.checked,
                        },
                      }))
                    }
                  />
                  <span>Summarize large diffs</span>
                </label>
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-950/35 p-4">
              <p className="text-xs uppercase tracking-[0.24em] text-cyan-200/70">
                Memory Policy
              </p>
              <div className="mt-4 grid gap-3">
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.memoryPolicy.enableRepositoryMemory}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        memoryPolicy: {
                          ...current.memoryPolicy,
                          enableRepositoryMemory: event.target.checked,
                        },
                      }))
                    }
                  />
                  <span>Enable repository memory</span>
                </label>
                <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.memoryPolicy.allowCrossTaskRecall}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        memoryPolicy: {
                          ...current.memoryPolicy,
                          allowCrossTaskRecall: event.target.checked,
                        },
                      }))
                    }
                  />
                  <span>Allow cross-task recall</span>
                </label>
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-950/35 p-4">
              <p className="text-xs uppercase tracking-[0.24em] text-cyan-200/70">
                ReAct Budget
              </p>
              <div className="mt-4 grid gap-3">
                <label className="grid gap-2 text-sm text-slate-200">
                  <span className="text-xs uppercase tracking-[0.18em] text-slate-300/60">Default Max Steps</span>
                  <input
                    type="number"
                    className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                    value={draft.reactBudget.defaultMaxSteps}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        reactBudget: {
                          ...current.reactBudget,
                          defaultMaxSteps: parsePositiveInteger(
                            event.target.value,
                            current.reactBudget.defaultMaxSteps,
                          ),
                        },
                      }))
                    }
                  />
                </label>
                <label className="grid gap-2 text-sm text-slate-200">
                  <span className="text-xs uppercase tracking-[0.18em] text-slate-300/60">Implementation Max Steps</span>
                  <input
                    type="number"
                    className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                    value={draft.reactBudget.implementationMaxSteps}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        reactBudget: {
                          ...current.reactBudget,
                          implementationMaxSteps: parsePositiveInteger(
                            event.target.value,
                            current.reactBudget.implementationMaxSteps,
                          ),
                        },
                      }))
                    }
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-slate-950/35 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-[0.24em] text-cyan-200/70">
                  LLM Policy
                </p>
                <p className="mt-1 text-sm text-slate-300/70">
                  Configure provider and model per stage for OpenAI and Anthropic-backed runs.
                </p>
              </div>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {stageModelFields.map((stageField) => (
                <div
                  key={stageField.key}
                  className="rounded-2xl border border-white/10 bg-black/20 p-4"
                >
                  <p className="text-sm font-medium text-white">{stageField.label}</p>
                  <div className="mt-3 grid gap-3">
                    <label className="grid gap-2 text-sm text-slate-200">
                      <span className="text-xs uppercase tracking-[0.18em] text-slate-300/60">Provider</span>
                      <select
                        className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                        value={draft.llmPolicy[stageField.key].provider}
                        onChange={(event) =>
                          updateStageModel(
                            stageField.key,
                            "provider",
                            event.target.value,
                          )
                        }
                      >
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                      </select>
                    </label>
                    <label className="grid gap-2 text-sm text-slate-200">
                      <span className="text-xs uppercase tracking-[0.18em] text-slate-300/60">Model</span>
                      <input
                        className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
                        value={draft.llmPolicy[stageField.key].model}
                        onChange={(event) =>
                          updateStageModel(stageField.key, "model", event.target.value)
                        }
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-slate-300/70">
              {message ?? "Profile changes are persisted immediately and affect future task snapshots."}
            </p>
            <div className="flex gap-3">
              <Button
                isDisabled={isSaving || isValidating}
                variant="secondary"
                onPress={validate}
              >
                {isValidating ? "Validating..." : "Validate Profile"}
              </Button>
              <Button
                isDisabled={isSaving || isValidating}
                variant="primary"
                className="bg-amber-300 text-slate-900"
                onPress={submit}
              >
                {isSaving ? "Saving..." : selectedProfile ? "Update Profile" : "Create Profile"}
              </Button>
            </div>
          </div>

          {validationResult ? (
            <div className="rounded-2xl border border-white/10 bg-slate-950/40 p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="font-medium text-white">
                  Dry-run validation
                </p>
                <span
                  className={`rounded-full px-3 py-1 text-xs uppercase tracking-[0.2em] ${
                    validationResult.ok
                      ? "bg-emerald-300/15 text-emerald-200"
                      : "bg-rose-300/15 text-rose-200"
                  }`}
                >
                  {validationResult.strategy}
                </span>
              </div>
              <div className="mt-4 grid gap-3">
                {validationResult.checks.map((check) => (
                  <div
                    key={check.name}
                    className="rounded-xl border border-white/10 bg-black/25 p-3"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-medium text-white">{check.name}</p>
                      <span
                        className={`text-xs uppercase tracking-[0.18em] ${
                          check.ok ? "text-emerald-200" : "text-rose-200"
                        }`}
                      >
                        {check.ok ? "ok" : "failed"}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-slate-300/75">{check.message}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </Card.Content>
      </Card>
    </div>
  );
}
