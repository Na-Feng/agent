"use client";

import {
  Card,
  Chip,
} from "@heroui/react";
import Link from "next/link";
import type {
  AgentRun,
  ApprovalRequest,
  Artifact,
  ContextSnapshotRecord,
  DevelopmentTask,
  ExecutionPlan,
  HandoffRequest,
  MemoryRecord,
  PullRequestCandidate,
  TaskEvent,
  TaskStageRun,
  ToolInvocation,
} from "@agent/contracts";
import { ApprovalActions } from "./approval-actions";
import { ArtifactViewer } from "./artifact-viewer";
import { HandoffActions } from "./handoff-actions";
import { TaskActions } from "./task-actions";

type TaskDetailPageProps = {
  task: DevelopmentTask;
  stageRuns: TaskStageRun[];
  agentRuns: AgentRun[];
  toolInvocations: ToolInvocation[];
  contextSnapshots: ContextSnapshotRecord[];
  artifacts: Artifact[];
  plans: ExecutionPlan[];
  taskMemory: MemoryRecord[];
  repositoryMemory: MemoryRecord[];
  approvals: ApprovalRequest[];
  handoffs: HandoffRequest[];
  candidate: PullRequestCandidate | null;
  events: TaskEvent[];
};

export function TaskDetailPage({
  task,
  stageRuns,
  agentRuns,
  toolInvocations,
  contextSnapshots,
  artifacts,
  plans,
  taskMemory,
  repositoryMemory,
  approvals,
  handoffs,
  candidate,
  events,
}: TaskDetailPageProps) {
  const diffArtifacts = artifacts.filter((artifact) =>
    artifact.kind.includes("diff"),
  );
  const logArtifacts = artifacts.filter((artifact) =>
    artifact.kind.includes("stdout") ||
    artifact.kind.includes("stderr") ||
    artifact.kind.startsWith("stage-"),
  );

  return (
    <div className="min-h-screen bg-[linear-gradient(180deg,_#07101b,_#050814_65%,_#03060b)] px-5 py-8 md:px-8">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        <Card className="border border-white/10 bg-white/7 backdrop-blur-xl">
          <Card.Content className="gap-5 p-7">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-3">
                <Link
                  href="/"
                  className="text-xs uppercase tracking-[0.3em] text-cyan-200/70 transition hover:text-cyan-100"
                >
                  Back to dashboard
                </Link>
                <h1 className="font-[family-name:var(--font-space)] text-4xl font-semibold text-white">
                  {task.title}
                </h1>
                <p className="max-w-3xl text-slate-200/75">{task.objective}</p>
              </div>
              <Chip color="warning" variant="soft" className="capitalize">
                {task.status}
              </Chip>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <code className="rounded-xl bg-black/30 px-3 py-2 text-sm text-slate-200">
                {task.id}
              </code>
              <code className="rounded-xl bg-black/30 px-3 py-2 text-sm text-slate-200">
                {task.repositoryProfileSnapshot.owner}/{task.repositoryProfileSnapshot.repo}
              </code>
              <code className="rounded-xl bg-black/30 px-3 py-2 text-sm text-slate-200">
                {task.targetBranch}
              </code>
            </div>
            <TaskActions taskId={task.id} status={task.status} />
          </Card.Content>
        </Card>

        <div className="grid gap-6">
          <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
            <Card className="border border-white/10 bg-white/6">
              <Card.Header>
                  <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                    Stage Timeline
                  </h2>
              </Card.Header>
              <Card.Content className="gap-4">
                  {stageRuns.map((run) => (
                    <div
                      key={run.id}
                      className="rounded-2xl border border-white/10 bg-slate-950/40 p-4"
                    >
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="font-medium text-white">{run.agentName}</p>
                          <p className="text-sm capitalize text-slate-300/70">
                            {run.stageName} · attempt {run.attemptNumber}
                          </p>
                        </div>
                        <Chip size="sm" variant="soft">
                          {run.status}
                        </Chip>
                      </div>
                      <p className="mt-3 text-sm leading-6 text-slate-200/70">
                        {run.summary || "No summary captured."}
                      </p>
                    </div>
                  ))}
              </Card.Content>
            </Card>
            <Card className="border border-white/10 bg-white/6">
              <Card.Header>
                  <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                    Pending Approvals & Handoffs
                  </h2>
              </Card.Header>
              <Card.Content className="gap-4">
                  {approvals.length === 0 && handoffs.length === 0 ? (
                    <p className="text-sm text-slate-300/70">
                      No approvals or handoffs recorded for this task.
                    </p>
                  ) : (
                    <>
                      {approvals.map((approval) => (
                        <div
                          key={approval.id}
                          className="rounded-2xl border border-white/10 bg-slate-950/40 p-4"
                        >
                          <p className="font-medium text-white">{approval.actionType}</p>
                          <p className="mt-2 text-sm text-slate-300/75">
                            {approval.reason}
                          </p>
                          {approval.status === "pending" ? (
                            <div className="mt-4">
                              <ApprovalActions approvalId={approval.id} />
                            </div>
                          ) : (
                            <Chip size="sm" variant="soft" className="mt-4 capitalize">
                              {approval.status}
                            </Chip>
                          )}
                        </div>
                      ))}
                      {handoffs.map((handoff) => (
                        <div
                          key={handoff.id}
                          className="rounded-2xl border border-cyan-300/15 bg-cyan-300/8 p-4"
                        >
                          <p className="font-medium text-white">{handoff.handoffType}</p>
                          <p className="mt-2 text-sm text-slate-300/75">{handoff.reason}</p>
                          {handoff.questions.length > 0 ? (
                            <ul className="mt-3 space-y-2 text-sm text-slate-200/80">
                              {handoff.questions.map((question) => (
                                <li key={question}>- {question}</li>
                              ))}
                            </ul>
                          ) : null}
                          {handoff.status === "pending" ? (
                            <HandoffActions
                              handoffId={handoff.id}
                              questions={handoff.questions}
                            />
                          ) : (
                            <Chip size="sm" variant="soft" className="mt-4 capitalize">
                              {handoff.status}
                            </Chip>
                          )}
                        </div>
                      ))}
                    </>
                  )}
              </Card.Content>
            </Card>
          </div>

          <Card className="border border-white/10 bg-white/6">
            <Card.Header>
              <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                Plans
              </h2>
            </Card.Header>
            <Card.Content className="gap-4">
              {plans.map((plan) => (
                <div
                  key={plan.id}
                  className="rounded-2xl border border-white/10 bg-slate-950/40 p-5"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-[family-name:var(--font-space)] text-xl text-white">
                      Execution Plan v{plan.planVersion}
                    </h3>
                    <Chip size="sm" variant="soft" className="capitalize">
                      {plan.status}
                    </Chip>
                  </div>
                  <p className="mt-3 text-slate-200/75">{plan.summary}</p>
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <div>
                      <p className="text-xs uppercase tracking-[0.25em] text-cyan-200/70">
                        Change Plan
                      </p>
                      <ul className="mt-2 space-y-2 text-sm text-slate-200/75">
                        {plan.changePlan.map((item: string) => (
                          <li key={item}>- {item}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="text-xs uppercase tracking-[0.25em] text-cyan-200/70">
                        Test Plan
                      </p>
                      <ul className="mt-2 space-y-2 text-sm text-slate-200/75">
                        {plan.testPlan.map((item: string) => (
                          <li key={item}>- {item}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              ))}
            </Card.Content>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="border border-white/10 bg-white/6">
              <Card.Header>
                <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                  Agent Runs
                </h2>
              </Card.Header>
              <Card.Content className="grid gap-4">
                {agentRuns.map((agentRun) => (
                  <div
                    key={agentRun.id}
                    className="rounded-2xl border border-white/10 bg-slate-950/40 p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-medium text-white">
                        {agentRun.modelProvider}/{agentRun.modelName}
                      </p>
                      <Chip size="sm" variant="soft">
                        {agentRun.stopReason}
                      </Chip>
                    </div>
                    <div className="mt-3 grid gap-2 text-sm text-slate-300/75">
                      <p>Prompt version: {agentRun.promptVersion}</p>
                      <p>
                        Tokens: in {agentRun.inputTokens} / out {agentRun.outputTokens}
                      </p>
                      <p>Latency: {agentRun.latencyMs} ms</p>
                      <p>ReAct steps: {agentRun.reactStepCount}</p>
                    </div>
                  </div>
                ))}
              </Card.Content>
            </Card>

            <Card className="border border-white/10 bg-white/6">
              <Card.Header>
                <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                  Context Snapshots
                </h2>
              </Card.Header>
              <Card.Content className="grid gap-4">
                {contextSnapshots.map((snapshot) => (
                  <div
                    key={snapshot.id}
                    className="rounded-2xl border border-white/10 bg-slate-950/40 p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-medium capitalize text-white">{snapshot.stageName}</p>
                      <Chip size="sm" variant="soft">
                        {snapshot.budgetTokens} tokens
                      </Chip>
                    </div>
                    <pre className="mt-3 overflow-auto rounded-xl bg-black/25 p-3 font-mono text-xs leading-6 text-slate-200/80">
                      {JSON.stringify(snapshot.sourceManifestJson, null, 2)}
                    </pre>
                  </div>
                ))}
              </Card.Content>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="border border-white/10 bg-white/6">
              <Card.Header>
                <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                  Diff View
                </h2>
              </Card.Header>
              <Card.Content>
                {diffArtifacts.length > 0 ? (
                  <ArtifactViewer artifacts={diffArtifacts} />
                ) : (
                  <p className="text-sm text-slate-300/70">
                    No diff artifacts recorded for this task.
                  </p>
                )}
              </Card.Content>
            </Card>

            <Card className="border border-white/10 bg-white/6">
              <Card.Header>
                <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                  Logs View
                </h2>
              </Card.Header>
              <Card.Content>
                {logArtifacts.length > 0 ? (
                  <ArtifactViewer artifacts={logArtifacts} />
                ) : (
                  <p className="text-sm text-slate-300/70">
                    No log artifacts recorded for this task.
                  </p>
                )}
              </Card.Content>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="border border-white/10 bg-white/6">
              <Card.Header>
                <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                  Artifacts
                </h2>
              </Card.Header>
              <Card.Content>
                <ArtifactViewer artifacts={artifacts} />
              </Card.Content>
            </Card>
            <Card className="border border-white/10 bg-white/6">
              <Card.Header>
                <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                  PR Candidate
                </h2>
              </Card.Header>
              <Card.Content className="gap-4">
                {candidate ? (
                  <>
                    <div className="flex flex-wrap items-center gap-3">
                      <Chip size="sm" variant="soft" className="capitalize">
                        {candidate.publishStatus}
                      </Chip>
                      {candidate.pullRequestState ? (
                        <Chip size="sm" variant="soft" className="capitalize">
                          PR {candidate.pullRequestState}
                        </Chip>
                      ) : null}
                      {candidate.latestCheckConclusion ? (
                        <Chip size="sm" variant="soft" className="capitalize">
                          Check {candidate.latestCheckConclusion}
                        </Chip>
                      ) : null}
                      {candidate.pullRequestUrl ? (
                        <a
                          href={candidate.pullRequestUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm text-cyan-200 underline-offset-4 transition hover:underline"
                        >
                          Open Pull Request
                        </a>
                      ) : null}
                    </div>
                    <code className="rounded-xl bg-black/30 px-3 py-2 text-sm text-slate-200">
                      {candidate.branchName}
                    </code>
                    {candidate.latestCheckName ? (
                      <p className="text-sm text-slate-300/75">
                        Latest check: {candidate.latestCheckName} ({candidate.latestCheckStatus}
                        {candidate.latestCheckConclusion
                          ? ` / ${candidate.latestCheckConclusion}`
                          : ""}
                        )
                      </p>
                    ) : null}
                    <h3 className="font-[family-name:var(--font-space)] text-2xl text-white">
                      {candidate.prTitle}
                    </h3>
                    <p className="whitespace-pre-wrap text-sm leading-7 text-slate-200/75">
                      {candidate.prBody}
                    </p>
                  </>
                ) : (
                  <p className="text-slate-200/75">No pull request candidate yet.</p>
                )}
              </Card.Content>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="border border-white/10 bg-white/6">
              <Card.Header>
                <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                  Task Memory
                </h2>
              </Card.Header>
              <Card.Content className="grid gap-4">
                {taskMemory.length > 0 ? (
                  taskMemory.map((record) => (
                    <div
                      key={record.id}
                      className="rounded-2xl border border-white/10 bg-slate-950/40 p-4"
                    >
                      <p className="text-sm font-medium text-white">{record.summary}</p>
                      <p className="mt-2 text-xs uppercase tracking-[0.18em] text-slate-300/60">
                        source {record.sourceArtifactId ?? "none"}
                      </p>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-slate-300/70">
                    No task memory records yet.
                  </p>
                )}
              </Card.Content>
            </Card>

            <Card className="border border-white/10 bg-white/6">
              <Card.Header>
                <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                  Repository Memory
                </h2>
              </Card.Header>
              <Card.Content className="grid gap-4">
                {repositoryMemory.length > 0 ? (
                  repositoryMemory.map((record) => (
                    <div
                      key={record.id}
                      className="rounded-2xl border border-white/10 bg-slate-950/40 p-4"
                    >
                      <p className="text-sm font-medium text-white">{record.summary}</p>
                      <p className="mt-2 text-xs uppercase tracking-[0.18em] text-slate-300/60">
                        freshness {record.freshnessRef ?? "n/a"}
                      </p>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-slate-300/70">
                    No repository memory records yet.
                  </p>
                )}
              </Card.Content>
            </Card>
          </div>

          <Card className="border border-white/10 bg-white/6">
            <Card.Header>
              <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                Tool Trace
              </h2>
            </Card.Header>
            <Card.Content className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-separate border-spacing-y-3">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-[0.22em] text-slate-300/70">
                    <th className="pb-2">Tool</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2">Side Effect</th>
                    <th className="pb-2">Duration</th>
                    <th className="pb-2">Artifacts</th>
                  </tr>
                </thead>
                <tbody>
                  {toolInvocations.map((invocation) => (
                    <tr key={invocation.id} className="rounded-2xl bg-slate-950/40">
                      <td className="rounded-l-2xl px-4 py-4 align-top text-sm text-white">
                        {invocation.toolName}
                      </td>
                      <td className="px-4 py-4 align-top">
                        <Chip size="sm" variant="soft" className="capitalize">
                          {invocation.status}
                        </Chip>
                      </td>
                      <td className="px-4 py-4 align-top text-sm text-slate-300/75">
                        {invocation.sideEffectClass}
                      </td>
                      <td className="px-4 py-4 align-top text-sm text-slate-300/75">
                        {invocation.durationMs} ms
                      </td>
                      <td className="rounded-r-2xl px-4 py-4 align-top text-sm text-slate-300/75">
                        {invocation.outputArtifactIds.join(", ") || "None"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card.Content>
          </Card>

          <Card className="border border-white/10 bg-white/6">
            <Card.Header>
              <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                Events
              </h2>
            </Card.Header>
            <Card.Content className="gap-3">
                {events.map((event) => (
                  <div
                    key={event.id}
                    className="rounded-2xl border border-white/10 bg-slate-950/40 p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-medium text-white">{event.eventType}</p>
                      <p className="text-xs uppercase tracking-[0.2em] text-slate-300/60">
                        {event.actorType}
                      </p>
                    </div>
                    <p className="mt-2 text-sm text-slate-300/75">
                      {JSON.stringify(event.payload)}
                    </p>
                  </div>
                ))}
            </Card.Content>
          </Card>
        </div>
      </div>
    </div>
  );
}
