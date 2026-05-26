"use client";

import { startTransition, useState } from "react";
import { Button, Card } from "@heroui/react";
import { useRouter } from "next/navigation";
import type { RepositoryProfile } from "@agent/contracts";
import { apiBaseUrl } from "../lib/api";

type CreateTaskFormProps = {
  repositoryProfiles: RepositoryProfile[];
};

export function CreateTaskForm({ repositoryProfiles }: CreateTaskFormProps) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [objective, setObjective] = useState("");
  const [acceptanceCriteria, setAcceptanceCriteria] = useState("");
  const [repositoryProfileId, setRepositoryProfileId] = useState(
    repositoryProfiles[0]?.id ?? "",
  );
  const [targetBranch, setTargetBranch] = useState(
    repositoryProfiles[0]?.defaultBranch ?? "main",
  );
  const [riskNotes, setRiskNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const selectedProfile =
    repositoryProfiles.find((profile) => profile.id === repositoryProfileId) ?? null;

  async function submitTask(): Promise<void> {
    setIsSubmitting(true);
    setMessage(null);

    try {
      const response = await fetch(`${apiBaseUrl}/tasks`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title,
          objective,
          acceptanceCriteria: acceptanceCriteria
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean),
          repositoryProfileId,
          targetBranch,
          riskNotes: riskNotes
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean),
          queueOnCreate: true,
        }),
      });

      if (!response.ok) {
        throw new Error(`Failed to create task: ${response.status}`);
      }

      setTitle("");
      setObjective("");
      setAcceptanceCriteria("");
      setRiskNotes("");
      setMessage("Task created and queued.");
      startTransition(() => {
        router.refresh();
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Failed to create task.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Card className="border border-white/15 bg-white/8 backdrop-blur-xl">
      <Card.Header className="flex flex-col items-start gap-2">
        <p className="text-xs uppercase tracking-[0.3em] text-amber-200/80">
          New Task
        </p>
        <h2 className="font-[family-name:var(--font-space)] text-2xl font-semibold text-white">
          Launch a Development Task
        </h2>
      </Card.Header>
      <Card.Content className="grid gap-4">
        <label className="grid gap-2 text-sm text-slate-200">
          <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">
            Title
          </span>
          <input
            className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
            placeholder="Fix checkout retry loop"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm text-slate-200">
          <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">
            Objective
          </span>
          <textarea
            className="min-h-28 rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
            placeholder="Stop duplicate retries after transient payment failures..."
            value={objective}
            onChange={(event) => setObjective(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm text-slate-200">
          <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">
            Acceptance Criteria
          </span>
          <textarea
            className="min-h-28 rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
            placeholder={"One criterion per line\nExisting refund paths remain green"}
            value={acceptanceCriteria}
            onChange={(event) => setAcceptanceCriteria(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm text-slate-200">
          <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">
            Repository Profile
          </span>
          <select
            className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
            value={repositoryProfileId}
            onChange={(event) => {
              const nextProfileId = event.target.value;
              setRepositoryProfileId(nextProfileId);
              const nextProfile = repositoryProfiles.find(
                (profile) => profile.id === nextProfileId,
              );
              setTargetBranch(nextProfile?.defaultBranch ?? "main");
            }}
          >
            {repositoryProfiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.owner}/{profile.repo}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-2 text-sm text-slate-200">
          <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">
            Target Branch
          </span>
          <input
            className="rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
            value={targetBranch}
            onChange={(event) => setTargetBranch(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm text-slate-200">
          <span className="text-xs uppercase tracking-[0.24em] text-slate-300/70">
            Risk Notes
          </span>
          <textarea
            className="min-h-24 rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-white outline-none transition focus:border-amber-300/60"
            placeholder={"Optional, one note per line\nTouches CI workflow files"}
            value={riskNotes}
            onChange={(event) => setRiskNotes(event.target.value)}
          />
        </label>

        {selectedProfile ? (
          <div className="rounded-2xl border border-white/10 bg-slate-950/35 p-4">
            <p className="text-xs uppercase tracking-[0.24em] text-cyan-200/70">
              Execution Preview
            </p>
            <div className="mt-3 grid gap-4 md:grid-cols-3">
              <div>
                <p className="text-xs uppercase tracking-[0.18em] text-slate-300/60">
                  Approval Gates
                </p>
                <ul className="mt-2 space-y-2 text-sm text-slate-200/80">
                  {selectedProfile.approvalPolicy.requireApprovalForPush ? (
                    <li>- Branch push</li>
                  ) : null}
                  {selectedProfile.approvalPolicy.requireApprovalForPullRequest ? (
                    <li>- Pull request creation</li>
                  ) : null}
                  {selectedProfile.approvalPolicy.requireApprovalForWorkflowChanges ? (
                    <li>- Workflow changes</li>
                  ) : null}
                  {!selectedProfile.approvalPolicy.requireApprovalForPush &&
                  !selectedProfile.approvalPolicy.requireApprovalForPullRequest &&
                  !selectedProfile.approvalPolicy.requireApprovalForWorkflowChanges ? (
                    <li>- No additional approval gates configured</li>
                  ) : null}
                </ul>
              </div>
              <div>
                <p className="text-xs uppercase tracking-[0.18em] text-slate-300/60">
                  Optional Agents
                </p>
                <ul className="mt-2 space-y-2 text-sm text-slate-200/80">
                  {selectedProfile.optionalAgents.length > 0 ? (
                    selectedProfile.optionalAgents.map((agent) => (
                      <li key={agent}>- {agent}</li>
                    ))
                  ) : (
                    <li>- No repository-level optional agents</li>
                  )}
                </ul>
              </div>
              <div>
                <p className="text-xs uppercase tracking-[0.18em] text-slate-300/60">
                  Required Checks
                </p>
                <ul className="mt-2 space-y-2 text-sm text-slate-200/80">
                  {selectedProfile.requiredChecks.map((check) => (
                    <li key={check}>- {check}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-white/60">
            {message ?? "The worker will pick this up as soon as it is queued."}
          </p>
          <Button
            isDisabled={isSubmitting}
            onPress={submitTask}
            variant="primary"
            className="bg-amber-300 font-medium text-slate-900"
          >
            {isSubmitting ? "Queueing..." : "Queue Task"}
          </Button>
        </div>
      </Card.Content>
    </Card>
  );
}
