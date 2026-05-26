"use client";

import Link from "next/link";
import { Button, Card, Chip } from "@heroui/react";
import { ArrowRight, Bot, GitPullRequest, ShieldCheck, Workflow } from "lucide-react";
import type { ApprovalRequest, RepositoryProfile } from "@agent/contracts";
import type { TaskListItem } from "../lib/api";
import { ApprovalActions } from "./approval-actions";
import { CreateTaskForm } from "./create-task-form";
import { RepositoryProfileManager } from "./repository-profile-manager";

type DashboardPageProps = {
  tasks: TaskListItem[];
  approvals: ApprovalRequest[];
  repositoryProfiles: RepositoryProfile[];
};

function StatusChip({ status }: { status: string }) {
  const color =
    status === "pr-ready"
      ? "success"
      : status === "awaiting-approval"
        ? "warning"
        : status === "failed"
          ? "danger"
          : "default";

  return (
    <Chip color={color} size="sm" variant="soft" className="capitalize">
      {status}
    </Chip>
  );
}

export function DashboardPage({
  tasks,
  approvals,
  repositoryProfiles,
}: DashboardPageProps) {
  const activeTasks = tasks.filter((task) => !["completed", "cancelled"].includes(task.status));
  const prReadyTasks = tasks.filter((task) => task.status === "pr-ready");

  return (
    <div className="relative overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,_rgba(251,191,36,0.18),_transparent_32%),radial-gradient(circle_at_top_right,_rgba(56,189,248,0.16),_transparent_26%),linear-gradient(180deg,_#09111f,_#050814_62%,_#04070e)]" />
      <div className="absolute inset-x-0 top-0 h-64 bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.06),transparent)] opacity-60 blur-3xl" />
      <div className="relative mx-auto flex min-h-screen max-w-7xl flex-col gap-8 px-5 py-8 md:px-8">
        <section className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
          <Card className="overflow-hidden border border-white/10 bg-white/8 shadow-2xl shadow-amber-500/10 backdrop-blur-xl">
            <Card.Content className="gap-8 p-7">
              <div className="flex items-start justify-between gap-6">
                <div className="space-y-4">
                  <p className="text-xs uppercase tracking-[0.35em] text-cyan-200/70">
                    Agent Control Plane
                  </p>
                  <div className="space-y-3">
                    <h1 className="font-[family-name:var(--font-space)] text-4xl font-semibold tracking-tight text-white md:text-5xl">
                      Code-delivery agents, wired into one operator console.
                    </h1>
                    <p className="max-w-2xl text-base leading-7 text-slate-200/72">
                      The platform tracks repository profiles, queues bounded
                      development tasks, runs the core pipeline, and prepares PR
                      candidates with explicit approvals and audit evidence.
                    </p>
                  </div>
                </div>
                <div className="hidden rounded-3xl border border-amber-300/20 bg-amber-300/10 p-4 lg:block">
                  <Workflow className="h-10 w-10 text-amber-200" />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <Card className="border border-white/10 bg-slate-950/40">
                  <Card.Content className="gap-2">
                    <div className="flex items-center gap-2 text-cyan-200">
                      <Bot className="h-4 w-4" />
                      <span className="text-xs uppercase tracking-[0.25em]">Active</span>
                    </div>
                    <p className="font-[family-name:var(--font-space)] text-3xl text-white">
                      {activeTasks.length}
                    </p>
                  </Card.Content>
                </Card>
                <Card className="border border-white/10 bg-slate-950/40">
                  <Card.Content className="gap-2">
                    <div className="flex items-center gap-2 text-amber-200">
                      <ShieldCheck className="h-4 w-4" />
                      <span className="text-xs uppercase tracking-[0.25em]">Approvals</span>
                    </div>
                    <p className="font-[family-name:var(--font-space)] text-3xl text-white">
                      {approvals.length}
                    </p>
                  </Card.Content>
                </Card>
                <Card className="border border-white/10 bg-slate-950/40">
                  <Card.Content className="gap-2">
                    <div className="flex items-center gap-2 text-emerald-200">
                      <GitPullRequest className="h-4 w-4" />
                      <span className="text-xs uppercase tracking-[0.25em]">PR Ready</span>
                    </div>
                    <p className="font-[family-name:var(--font-space)] text-3xl text-white">
                      {prReadyTasks.length}
                    </p>
                  </Card.Content>
                </Card>
              </div>
            </Card.Content>
          </Card>
          <CreateTaskForm repositoryProfiles={repositoryProfiles} />
        </section>

        <section className="grid gap-8">
          <Card className="border border-white/10 bg-white/6 backdrop-blur-xl">
            <Card.Header className="flex justify-between">
              <div>
                <p className="text-xs uppercase tracking-[0.28em] text-slate-300/70">
                  Development Tasks
                </p>
                <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                  Queue and execution overview
                </h2>
              </div>
              <Link
                href="/tasks"
                className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/10 px-4 py-2 text-sm text-white transition hover:bg-white/15"
              >
                Browse all tasks
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Card.Header>
            <Card.Content className="overflow-x-auto">
              <table className="w-full min-w-[900px] border-separate border-spacing-y-3">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-[0.22em] text-slate-300/70">
                    <th className="pb-2">Task</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2">Repository</th>
                    <th className="pb-2">Plan</th>
                    <th className="pb-2">Approvals</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((task) => (
                    <tr key={task.id} className="rounded-2xl bg-slate-950/40">
                      <td className="rounded-l-2xl px-4 py-4 align-top">
                        <div className="space-y-1">
                          <Link
                            href={`/tasks/${task.id}`}
                            className="font-medium text-white transition hover:text-amber-200"
                          >
                            {task.title}
                          </Link>
                          <p className="max-w-xl text-sm text-slate-300/70">
                            {task.objective}
                          </p>
                        </div>
                      </td>
                      <td className="px-4 py-4 align-top">
                        <StatusChip status={task.status} />
                      </td>
                      <td className="px-4 py-4 align-top">
                        <code className="rounded-xl bg-black/30 px-3 py-2 text-sm text-slate-200">
                          {task.repositoryProfileSnapshot.owner}/{task.repositoryProfileSnapshot.repo}
                        </code>
                      </td>
                      <td className="px-4 py-4 align-top text-sm text-slate-300">
                        {task.latestPlan?.summary ?? "No execution plan yet"}
                      </td>
                      <td className="rounded-r-2xl px-4 py-4 align-top text-sm text-slate-200">
                        {task.approvalCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card.Content>
          </Card>

          <div className="grid gap-8 lg:grid-cols-2">
            <Card className="border border-white/10 bg-white/6 backdrop-blur-xl">
              <Card.Header>
                <div>
                  <p className="text-xs uppercase tracking-[0.28em] text-slate-300/70">
                    Approval Queue
                  </p>
                  <h2 className="font-[family-name:var(--font-space)] text-2xl text-white">
                    Human gates and push controls
                  </h2>
                </div>
              </Card.Header>
              <Card.Content className="grid gap-4">
              {approvals.length === 0 ? (
                <p className="rounded-2xl border border-white/10 bg-slate-950/40 p-4 text-slate-200">
                  No pending approvals. The queue is clear.
                </p>
              ) : (
                approvals.map((approval) => (
                  <div
                    key={approval.id}
                    className="rounded-2xl border border-amber-300/15 bg-amber-100/8 p-4 backdrop-blur-xl"
                  >
                    <div className="flex flex-col items-start gap-2">
                      <div className="flex w-full items-center justify-between gap-3">
                        <div>
                          <p className="text-xs uppercase tracking-[0.25em] text-amber-200/70">
                            Approval Gate
                          </p>
                          <h3 className="font-[family-name:var(--font-space)] text-xl text-white">
                            {approval.actionType}
                          </h3>
                        </div>
                        <StatusChip status={approval.status} />
                      </div>
                      <p className="text-sm leading-6 text-slate-200/75">
                        {approval.reason}
                      </p>
                    </div>
                    <div className="mt-4 grid gap-4">
                      <code className="rounded-xl bg-black/30 px-3 py-2 text-sm text-slate-200">
                        {approval.developmentTaskId}
                      </code>
                      <ApprovalActions approvalId={approval.id} />
                    </div>
                  </div>
                ))
              )}
              </Card.Content>
            </Card>
          </div>

          <RepositoryProfileManager repositoryProfiles={repositoryProfiles} />
        </section>
      </div>
    </div>
  );
}
