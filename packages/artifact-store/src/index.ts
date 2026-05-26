import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Artifact } from "@agent/contracts";
import { getPlatformStore } from "@agent/platform-store";

export class ArtifactStore {
  constructor(private readonly rootDir = ".data/artifacts") {
    mkdirSync(this.rootDir, { recursive: true });
  }

  saveText(
    taskId: string,
    kind: string,
    summary: string,
    content: string,
    contentType = "text/plain",
  ): Artifact {
    const fileName = `${Date.now()}-${kind.replace(/[^a-z0-9-]+/gi, "-").toLowerCase()}.txt`;
    const storageKey = join(taskId, fileName);
    const fullPath = join(this.rootDir, storageKey);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, "utf8");

    return getPlatformStore().saveArtifact({
      developmentTaskId: taskId,
      kind,
      storageKey,
      contentType,
      summary,
    });
  }

  readText(artifact: Artifact): string {
    const fullPath = join(this.rootDir, artifact.storageKey);
    return readFileSync(fullPath, "utf8");
  }
}

let singletonArtifactStore: ArtifactStore | undefined;

export function getArtifactStore(): ArtifactStore {
  if (!singletonArtifactStore) {
    singletonArtifactStore = new ArtifactStore(process.env.AGENT_ARTIFACT_ROOT || ".data/artifacts");
  }

  return singletonArtifactStore;
}
