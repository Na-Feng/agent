import type {
  AgentRun,
  ApprovalRequest,
  Artifact,
  ContextSnapshotRecord,
  CreateRepositoryProfileInput,
  DevelopmentTask,
  ExecutionPlan,
  HandoffRequest,
  MemoryRecord,
  PullRequestCandidate,
  RepositoryProfile,
  TaskEvent,
  TaskStageRun,
  ToolInvocation,
} from "@agent/contracts";

export type TaskListItem = DevelopmentTask & {
  latestPlan: ExecutionPlan | null;
  approvalCount: number;
  latestCandidate: PullRequestCandidate | null;
};

type TaskDetail = {
  task: DevelopmentTask;
  eventVersion: number;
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

export type ArtifactContentResponse = {
  artifact: Artifact;
  content: string;
};

export type RepositoryProfileValidationResponse = {
  ok: boolean;
  strategy: string;
  checks: Array<{
    name: string;
    ok: boolean;
    message: string;
  }>;
};

export async function fetchEventVersion(): Promise<number> {
  const result = await request<{ eventVersion: number }>("/events/version");
  return result.eventVersion;
}

const apiBaseUrl = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

async function request<T>(path: string): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`API request failed: ${response.status}`);
  }

  return (await response.json()) as T;
}

export async function fetchTasks(): Promise<TaskListItem[]> {
  const result = await request<{ items: TaskListItem[] }>("/tasks");
  return result.items;
}

export async function fetchRepositoryProfiles(): Promise<RepositoryProfile[]> {
  const result = await request<{ items: RepositoryProfile[] }>("/repository-profiles");
  return result.items;
}

export async function fetchApprovals(): Promise<ApprovalRequest[]> {
  const result = await request<{ items: ApprovalRequest[] }>("/approvals");
  return result.items;
}

export async function fetchHandoffs(): Promise<HandoffRequest[]> {
  const result = await request<{ items: HandoffRequest[] }>("/handoffs");
  return result.items;
}

export async function fetchTaskDetail(taskId: string): Promise<TaskDetail> {
  return request<TaskDetail>(`/tasks/${taskId}`);
}

export async function fetchArtifactContent(
  artifactId: string,
): Promise<ArtifactContentResponse> {
  return request<ArtifactContentResponse>(`/artifacts/${artifactId}/content`);
}

export function getArtifactDownloadUrl(artifactId: string): string {
  return `${apiBaseUrl}/artifacts/${artifactId}/download`;
}

export async function saveRepositoryProfile(
  profile: CreateRepositoryProfileInput,
  existingId?: string,
): Promise<RepositoryProfile> {
  const response = await fetch(
    `${apiBaseUrl}/repository-profiles${existingId ? `/${existingId}` : ""}`,
    {
      method: existingId ? "PUT" : "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(profile),
    },
  );

  if (!response.ok) {
    throw new Error(`Repository profile save failed: ${response.status}`);
  }

  return (await response.json()) as RepositoryProfile;
}

export async function validateRepositoryProfile(
  profile: CreateRepositoryProfileInput,
): Promise<RepositoryProfileValidationResponse> {
  const response = await fetch(`${apiBaseUrl}/repository-profiles/validate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(profile),
  });

  if (!response.ok) {
    throw new Error(`Repository profile validation failed: ${response.status}`);
  }

  return (await response.json()) as RepositoryProfileValidationResponse;
}

export { apiBaseUrl };
