import type { MemoryRecord } from "@agent/contracts";
import { getPlatformStore } from "@agent/platform-store";

export class MemorySystem {
  searchTaskMemory(taskId: string, query: string): MemoryRecord[] {
    return getPlatformStore().searchMemory("task", query, undefined, taskId);
  }

  searchRepositoryMemory(repositoryProfileId: string, query: string): MemoryRecord[] {
    return getPlatformStore().searchMemory("repository", query, repositoryProfileId, undefined);
  }

  writeTaskMemory(
    taskId: string,
    repositoryProfileId: string,
    summary: string,
    sourceArtifactId?: string,
  ): MemoryRecord {
    return getPlatformStore().saveMemoryRecord({
      scope: "task",
      repositoryProfileId,
      developmentTaskId: taskId,
      sourceArtifactId: sourceArtifactId ?? null,
      summary,
      freshnessRef: null,
      lastUsedAt: null,
    });
  }

  writeRepositoryMemory(
    repositoryProfileId: string,
    summary: string,
    freshnessRef?: string,
    sourceArtifactId?: string,
  ): MemoryRecord {
    return getPlatformStore().saveMemoryRecord({
      scope: "repository",
      repositoryProfileId,
      developmentTaskId: null,
      sourceArtifactId: sourceArtifactId ?? null,
      summary,
      freshnessRef: freshnessRef ?? null,
      lastUsedAt: null,
    });
  }
}
