import type {
  ContextPacket,
  DevelopmentTask,
  MemoryRecord,
  RepositoryProfile,
  StageName,
} from "@agent/contracts";

type BuildContextPacketInput = {
  stage: StageName;
  task: DevelopmentTask;
  profile: RepositoryProfile;
  artifactRefs?: string[];
  memoryRecords?: MemoryRecord[];
  relevantFiles?: string[];
  summary?: string;
};

const stageKeywords: Record<StageName, string[]> = {
  clarification: ["clarify", "question", "scope", "acceptance"],
  research: ["research", "architecture", "file", "module", "risk"],
  planning: ["plan", "change", "test", "risk", "assumption"],
  implementation: ["implement", "file", "patch", "diff", "command"],
  testing: ["test", "lint", "build", "failure", "validation"],
  review: ["review", "finding", "risk", "approve", "escalate"],
  pr: ["pr", "branch", "publish", "candidate", "summary"],
  security: ["security", "vulnerability", "secret", "risk", "path"],
  performance: ["performance", "benchmark", "latency", "slow", "hot"],
  documentation: ["documentation", "docs", "readme", "guide", "note"],
};

export function buildContextPacket({
  stage,
  task,
  profile,
  artifactRefs = [],
  memoryRecords = [],
  relevantFiles = [],
  summary = "",
}: BuildContextPacketInput): ContextPacket {
  const tokenBudget = profile.contextPolicy.maxInputTokens;
  const topMemoryRefs = rankMemoryRecords(stage, task, memoryRecords)
    .slice(0, 8)
    .map((record) => record.id);

  return {
    objective: `[${stage}] ${task.objective}`,
    relevantFiles: rankRelevantFiles(stage, relevantFiles).slice(
      0,
      profile.contextPolicy.maxFilesPerStage,
    ),
    artifactRefs,
    memoryRefs: topMemoryRefs,
    tokenBudget,
    summary,
  };
}

function rankMemoryRecords(
  stage: StageName,
  task: DevelopmentTask,
  records: MemoryRecord[],
): MemoryRecord[] {
  const taskTokens = task.objective
    .toLowerCase()
    .split(/[^a-z0-9]+/gi)
    .filter((token) => token.length > 3);
  const keywords = stageKeywords[stage];

  return [...records].sort((left, right) => {
    return scoreMemoryRecord(right, taskTokens, keywords) - scoreMemoryRecord(left, taskTokens, keywords);
  });
}

function scoreMemoryRecord(
  record: MemoryRecord,
  taskTokens: string[],
  keywords: string[],
): number {
  const summary = record.summary.toLowerCase();
  let score = 0;

  if (record.scope === "task") {
    score += 3;
  }

  for (const keyword of keywords) {
    if (summary.includes(keyword)) {
      score += 3;
    }
  }

  for (const token of taskTokens) {
    if (summary.includes(token)) {
      score += 1;
    }
  }

  const createdAtMs = Date.parse(record.createdAt);
  if (Number.isFinite(createdAtMs)) {
    score += createdAtMs / 1e15;
  }

  return score;
}

function rankRelevantFiles(stage: StageName, files: string[]): string[] {
  const keywords = stageKeywords[stage];

  return [...files].sort((left, right) => {
    return scoreFilePath(right, keywords) - scoreFilePath(left, keywords);
  });
}

function scoreFilePath(path: string, keywords: string[]): number {
  const lowered = path.toLowerCase();
  let score = 0;

  if (lowered === "package.json") {
    score += 5;
  }

  if (lowered.includes("readme")) {
    score += 4;
  }

  if (lowered.includes("test")) {
    score += 4;
  }

  if (lowered.includes("src")) {
    score += 3;
  }

  if (lowered.endsWith(".ts") || lowered.endsWith(".tsx") || lowered.endsWith(".js") || lowered.endsWith(".jsx")) {
    score += 2;
  }

  for (const keyword of keywords) {
    if (lowered.includes(keyword)) {
      score += 2;
    }
  }

  return score;
}
