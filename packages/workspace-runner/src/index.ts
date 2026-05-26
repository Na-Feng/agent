import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createId, nowIso } from "@agent/contracts";
import { dirname, join, relative, resolve } from "node:path";
import { runCommand } from "@agent/command-runner";
import type { DevelopmentTask, RepositoryProfile } from "@agent/contracts";
import { GithubAdapter } from "@agent/github-adapter";

export type WorkspaceHandle = {
  taskId: string;
  rootDir: string;
};

type PatchBlockLine = {
  kind: "context" | "remove" | "add";
  text: string;
};

type UpdateOperation = {
  type: "update";
  path: string;
  moveTo?: string;
  blocks: PatchBlockLine[][];
};

type AddOperation = {
  type: "add";
  path: string;
  content: string[];
};

type DeleteOperation = {
  type: "delete";
  path: string;
};

type PatchOperation = UpdateOperation | AddOperation | DeleteOperation;

const ignoredWorkspaceSegments = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  ".data",
  "coverage",
]);

export class WorkspaceRunner {
  private readonly githubAdapter: GithubAdapter;

  constructor(private readonly rootDir = ".data/workspaces") {
    mkdirSync(this.rootDir, { recursive: true });
    this.githubAdapter = new GithubAdapter();
  }

  getWorkspacePath(taskId: string): string {
    return join(this.rootDir, taskId);
  }

  async prepareWorkspace(
    task: DevelopmentTask,
    profile: RepositoryProfile,
  ): Promise<WorkspaceHandle> {
    const taskRoot = join(this.rootDir, task.id);
    rmSync(taskRoot, { recursive: true, force: true });

    if (profile.sourcePath && existsSync(profile.sourcePath)) {
      mkdirSync(taskRoot, { recursive: true });
      cpSync(profile.sourcePath, taskRoot, {
        recursive: true,
        filter: (source) => {
          const rel = relative(profile.sourcePath!, source);
          return shouldCopySourcePath(rel);
        },
      });
      await initializeWorkspaceGit(taskRoot, profile.defaultBranch);
      const sourceRemoteUrl = existsSync(join(profile.sourcePath, ".git"))
        ? await getGitRemoteUrl(profile.sourcePath)
        : undefined;
      const preferredRemoteUrl =
        sourceRemoteUrl ??
        this.githubAdapter.getPreferredRepositoryUrl(profile.owner, profile.repo);
      await setWorkspaceRemoteUrl(taskRoot, preferredRemoteUrl);
    } else if (await this.tryCloneGithubRepository(taskRoot, profile)) {
      await configureWorkspaceGitIdentity(taskRoot);
    } else {
      mkdirSync(taskRoot, { recursive: true });
      writeFileSync(
        join(taskRoot, "TASK.md"),
        `# ${task.title}\n\n${task.objective}\n`,
        "utf8",
      );
      await initializeWorkspaceGit(taskRoot, profile.defaultBranch);
      await setWorkspaceRemoteUrl(
        taskRoot,
        this.githubAdapter.getPreferredRepositoryUrl(profile.owner, profile.repo),
      ).catch(() => null);
    }

    return {
      taskId: task.id,
      rootDir: taskRoot,
    };
  }

  destroyWorkspace(handle: WorkspaceHandle): void {
    rmSync(handle.rootDir, { recursive: true, force: true });
  }

  async validateProfile(profile: RepositoryProfile): Promise<{
    ok: boolean;
    strategy: "sourcePath-copy" | "github-clone" | "task-template";
    checks: Array<{ name: string; ok: boolean; message: string }>;
  }> {
    const checks: Array<{ name: string; ok: boolean; message: string }> = [];

    if (profile.sourcePath) {
      const exists = existsSync(profile.sourcePath);
      checks.push({
        name: "sourcePath",
        ok: exists,
        message: exists
          ? `Found source path: ${profile.sourcePath}`
          : `Source path does not exist: ${profile.sourcePath}`,
      });
    } else {
      const publicUrl = this.githubAdapter.getRepositoryCloneUrl(profile.owner, profile.repo);
      const lsRemote = await runCommand(`git ls-remote ${publicUrl} HEAD`, {
        cwd: process.cwd(),
        timeoutMs: 20_000,
      }).catch(() => null);

      checks.push({
        name: "github-remote",
        ok: Boolean(lsRemote && lsRemote.exitCode === 0),
        message:
          lsRemote && lsRemote.exitCode === 0
            ? `GitHub repository is reachable: ${publicUrl}`
            : `GitHub repository reachability could not be confirmed: ${publicUrl}`,
      });
    }

    const validationTask: DevelopmentTask = {
      id: createId("validate"),
      title: "Validate Repository Profile",
      objective: "Dry-run workspace bootstrap for repository profile validation.",
      acceptanceCriteria: ["Workspace bootstrap succeeds"],
      repositoryProfileId: profile.id,
      repositoryProfileSnapshot: profile,
      targetBranch: profile.defaultBranch,
      riskNotes: [],
      status: "draft",
      priority: "low",
      createdBy: "validator",
      createdAt: nowIso(),
      updatedAt: nowIso(),
      completedAt: null,
    };

    let handle: WorkspaceHandle | undefined;
    try {
      handle = await this.prepareWorkspace(validationTask, profile);
      const entries = listWorkspaceEntries(handle.rootDir).slice(0, 12);
      checks.push({
        name: "workspace-bootstrap",
        ok: true,
        message: `Workspace bootstrapped with ${entries.length} top-level entries.`,
      });
      return {
        ok: checks.every((check) => check.ok),
        strategy: profile.sourcePath ? "sourcePath-copy" : "github-clone",
        checks,
      };
    } catch (error) {
      checks.push({
        name: "workspace-bootstrap",
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      });
      return {
        ok: false,
        strategy: profile.sourcePath ? "sourcePath-copy" : "task-template",
        checks,
      };
    } finally {
      if (handle) {
        this.destroyWorkspace(handle);
      }
    }
  }

  private async tryCloneGithubRepository(
    taskRoot: string,
    profile: RepositoryProfile,
  ): Promise<boolean> {
    const preferredUrl = this.githubAdapter.getPreferredRepositoryUrl(
      profile.owner,
      profile.repo,
    );
    const publicUrl = this.githubAdapter.getRepositoryCloneUrl(profile.owner, profile.repo);
    const urlsToTry = Array.from(new Set([preferredUrl, publicUrl]));

    for (const url of urlsToTry) {
      const result = await runCommand(
        `git clone --depth 1 --branch ${profile.defaultBranch} "${url}" "${taskRoot}"`,
        {
          cwd: dirname(taskRoot),
          timeoutMs: 120_000,
        },
      ).catch(() => null);

      if (result && result.exitCode === 0) {
        return true;
      }

      rmSync(taskRoot, { recursive: true, force: true });
    }

    return false;
  }
}

function shouldCopySourcePath(relativePath: string): boolean {
  if (!relativePath || relativePath === ".") {
    return true;
  }

  const segments = relativePath.split(/[\\/]+/).filter(Boolean);
  return !segments.some((segment) => ignoredWorkspaceSegments.has(segment));
}

function ensureInsideWorkspace(rootDir: string, path: string): string {
  const normalizedRoot = resolve(rootDir);
  const resolvedPath = resolve(rootDir, path);

  if (!resolvedPath.startsWith(normalizedRoot)) {
    throw new Error(`Path escapes workspace: ${path}`);
  }

  return resolvedPath;
}

async function initializeWorkspaceGit(
  rootDir: string,
  defaultBranch: string,
): Promise<void> {
  await runCommand(`git init -b ${defaultBranch}`, { cwd: rootDir });
  await configureWorkspaceGitIdentity(rootDir);
  await runCommand("git add .", { cwd: rootDir });
  await runCommand(`git commit -m "Task workspace baseline"`, { cwd: rootDir });
}

async function configureWorkspaceGitIdentity(rootDir: string): Promise<void> {
  await runCommand(`git config user.name "Agent Runtime"`, { cwd: rootDir });
  await runCommand(`git config user.email "agent-runtime@example.com"`, { cwd: rootDir });
}

async function getGitRemoteUrl(rootDir: string): Promise<string | undefined> {
  const result = await runCommand("git remote get-url origin", {
    cwd: rootDir,
    timeoutMs: 10_000,
  }).catch(() => null);

  if (!result || result.exitCode !== 0) {
    return undefined;
  }

  const url = result.stdout.trim();
  return url.length > 0 ? url : undefined;
}

export function listWorkspaceEntries(rootDir: string, path = "."): string[] {
  const target = ensureInsideWorkspace(rootDir, path);
  return readdirSync(target).map((entry) => join(path, entry));
}

export function readWorkspaceFile(rootDir: string, path: string): string {
  return readFileSync(ensureInsideWorkspace(rootDir, path), "utf8");
}

export function writeWorkspaceFile(rootDir: string, path: string, content: string): void {
  const target = ensureInsideWorkspace(rootDir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
}

export function searchWorkspace(
  rootDir: string,
  query: string,
): Array<{ path: string; snippet: string }> {
  const results: Array<{ path: string; snippet: string }> = [];

  function walk(currentDir: string): void {
    for (const entry of readdirSync(currentDir)) {
      const fullPath = join(currentDir, entry);
      const stats = statSync(fullPath);

      if (stats.isDirectory()) {
        if (entry === "node_modules" || entry === ".git") {
          continue;
        }

        walk(fullPath);
        continue;
      }

      if (!stats.isFile()) {
        continue;
      }

      try {
        const content = readFileSync(fullPath, "utf8");
        const index = content.toLowerCase().indexOf(query.toLowerCase());
        if (index >= 0) {
          const snippet = content.slice(
            Math.max(0, index - 60),
            Math.min(content.length, index + 120),
          );
          results.push({
            path: relative(rootDir, fullPath),
            snippet,
          });
        }
      } catch {
        continue;
      }
    }
  }

  walk(resolve(rootDir));
  return results.slice(0, 50);
}

export async function checkoutWorkspaceBranch(
  rootDir: string,
  branchName: string,
  fromRef = "HEAD",
): Promise<{ branchName: string; headSha: string }> {
  const cleanBranchName = branchName.replace(/[^a-zA-Z0-9/_-]+/g, "-");
  await runCommand(`git switch -C ${cleanBranchName} ${fromRef}`, { cwd: rootDir });
  const sha = await runCommand("git rev-parse HEAD", { cwd: rootDir });

  return {
    branchName: cleanBranchName,
    headSha: sha.stdout.trim(),
  };
}

export async function switchWorkspaceBranch(
  rootDir: string,
  branchName: string,
): Promise<void> {
  await runCommand(`git switch ${branchName}`, { cwd: rootDir });
}

export async function getWorkspaceRemoteUrl(
  rootDir: string,
  remoteName = "origin",
): Promise<string | undefined> {
  const result = await runCommand(`git remote get-url ${remoteName}`, {
    cwd: rootDir,
    timeoutMs: 10_000,
  }).catch(() => null);

  if (!result || result.exitCode !== 0) {
    return undefined;
  }

  const url = result.stdout.trim();
  return url.length > 0 ? url : undefined;
}

export async function setWorkspaceRemoteUrl(
  rootDir: string,
  remoteUrl: string,
  remoteName = "origin",
): Promise<void> {
  const existingUrl = await getWorkspaceRemoteUrl(rootDir, remoteName);
  const command = existingUrl
    ? `git remote set-url ${remoteName} "${remoteUrl}"`
    : `git remote add ${remoteName} "${remoteUrl}"`;
  await runCommand(command, { cwd: rootDir, timeoutMs: 10_000 });
}

export async function commitWorkspaceChanges(
  rootDir: string,
  message: string,
): Promise<{ committed: boolean; headSha: string }> {
  await runCommand("git add -A", { cwd: rootDir });
  const diffCheck = await runCommand("git diff --cached --quiet", { cwd: rootDir }).catch(
    () => ({ exitCode: 1, stdout: "", stderr: "", command: "", cwd: rootDir, durationMs: 0, timedOut: false }),
  );

  if (diffCheck.exitCode === 0) {
    const sha = await runCommand("git rev-parse HEAD", { cwd: rootDir });
    return {
      committed: false,
      headSha: sha.stdout.trim(),
    };
  }

  await runCommand(`git commit -m "${message.replace(/"/g, '\\"')}"`, { cwd: rootDir });
  const sha = await runCommand("git rev-parse HEAD", { cwd: rootDir });
  return {
    committed: true,
    headSha: sha.stdout.trim(),
  };
}

export async function pushWorkspaceBranch(
  rootDir: string,
  branchName: string,
): Promise<{ pushed: boolean; remoteRef: string; stdout: string; stderr: string }> {
  const result = await runCommand(`git push -u origin ${branchName}`, {
    cwd: rootDir,
    timeoutMs: 120_000,
  });

  return {
    pushed: result.exitCode === 0,
    remoteRef: `refs/heads/${branchName}`,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

export async function getWorkspaceDiff(
  rootDir: string,
  options?: {
    baseRef?: string;
    headRef?: string;
    paths?: string[];
    unifiedLines?: number;
  },
): Promise<{
  diffText: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
}> {
  const baseRef = options?.baseRef ?? "HEAD";
  const headRef = options?.headRef;
  const unifiedLines = options?.unifiedLines ?? 3;
  const pathPart = options?.paths?.length
    ? ` -- ${options.paths.map((path) => `"${path}"`).join(" ")}`
    : "";
  const revisionPart = headRef ? `${baseRef} ${headRef}` : baseRef;
  const diff = await runCommand(
    `git diff --no-ext-diff --unified=${unifiedLines} ${revisionPart}${pathPart}`,
    { cwd: rootDir },
  );

  const numstat = await runCommand(`git diff --numstat ${revisionPart}${pathPart}`, {
    cwd: rootDir,
  });
  const rows = numstat.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let insertions = 0;
  let deletions = 0;
  for (const row of rows) {
    const [ins, del] = row.split(/\s+/);
    insertions += Number(ins) || 0;
    deletions += Number(del) || 0;
  }

  return {
    diffText: diff.stdout,
    filesChanged: rows.length,
    insertions,
    deletions,
  };
}

export function applyWorkspacePatch(
  rootDir: string,
  patch: string,
): { filesChanged: string[] } {
  const operations = parsePatch(patch);
  const changedFiles: string[] = [];

  for (const operation of operations) {
    if (operation.type === "add") {
      const target = ensureInsideWorkspace(rootDir, operation.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, operation.content.join("\n"), "utf8");
      changedFiles.push(operation.path);
      continue;
    }

    if (operation.type === "delete") {
      const target = ensureInsideWorkspace(rootDir, operation.path);
      if (existsSync(target)) {
        unlinkSync(target);
      }
      changedFiles.push(operation.path);
      continue;
    }

    const source = ensureInsideWorkspace(rootDir, operation.path);
    const originalText = existsSync(source) ? readFileSync(source, "utf8") : "";
    const updatedText = applyUpdateOperation(originalText, operation);

    const destination = operation.moveTo
      ? ensureInsideWorkspace(rootDir, operation.moveTo)
      : source;

    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, updatedText, "utf8");

    if (operation.moveTo && source !== destination && existsSync(source)) {
      rmSync(source, { force: true });
    }

    changedFiles.push(operation.moveTo ?? operation.path);
  }

  return { filesChanged: changedFiles };
}

export function getPatchChangedPaths(patch: string): string[] {
  return parsePatch(patch).map((operation) => {
    if (operation.type === "add" || operation.type === "delete") {
      return operation.path;
    }

    return operation.moveTo ?? operation.path;
  });
}

function parsePatch(patch: string): PatchOperation[] {
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "*** Begin Patch") {
    throw new Error("Patch must start with *** Begin Patch");
  }

  const operations: PatchOperation[] = [];
  let index = 1;

  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined) {
      break;
    }
    if (line === "*** End Patch") {
      break;
    }

    if (line.startsWith("*** Add File: ")) {
      const path = line.slice("*** Add File: ".length);
      const content: string[] = [];
      index += 1;

      while (index < lines.length) {
        const contentLine = lines[index];
        if (contentLine === undefined || contentLine.startsWith("*** ")) {
          break;
        }

        if (!contentLine.startsWith("+")) {
          throw new Error(`Invalid add file line: ${contentLine}`);
        }
        content.push(contentLine.slice(1));
        index += 1;
      }

      operations.push({ type: "add", path, content });
      continue;
    }

    if (line.startsWith("*** Delete File: ")) {
      operations.push({
        type: "delete",
        path: line.slice("*** Delete File: ".length),
      });
      index += 1;
      continue;
    }

    if (line.startsWith("*** Update File: ")) {
      const path = line.slice("*** Update File: ".length);
      let moveTo: string | undefined;
      const blocks: PatchBlockLine[][] = [];
      let currentBlock: PatchBlockLine[] = [];
      index += 1;

      const moveLine = lines[index];
      if (moveLine?.startsWith("*** Move to: ")) {
        moveTo = moveLine.slice("*** Move to: ".length);
        index += 1;
      }

      while (index < lines.length) {
        const patchLine = lines[index];
        if (patchLine === undefined || patchLine.startsWith("*** ")) {
          break;
        }

        if (patchLine === "@@" || patchLine.startsWith("@@ ")) {
          if (currentBlock.length > 0) {
            blocks.push(currentBlock);
            currentBlock = [];
          }
          index += 1;
          continue;
        }

        if (patchLine.startsWith("+")) {
          currentBlock.push({ kind: "add", text: patchLine.slice(1) });
        } else if (patchLine.startsWith("-")) {
          currentBlock.push({ kind: "remove", text: patchLine.slice(1) });
        } else if (patchLine.startsWith(" ")) {
          currentBlock.push({ kind: "context", text: patchLine.slice(1) });
        } else if (patchLine.length === 0) {
          currentBlock.push({ kind: "context", text: "" });
        } else {
          throw new Error(`Unsupported patch line: ${patchLine}`);
        }

        index += 1;
      }

      if (currentBlock.length > 0) {
        blocks.push(currentBlock);
      }

      operations.push({
        type: "update",
        path,
        moveTo,
        blocks,
      });
      continue;
    }

    throw new Error(`Unsupported patch operation: ${line}`);
  }

  return operations;
}

function applyUpdateOperation(
  originalText: string,
  operation: UpdateOperation,
): string {
  const sourceLines = originalText.split("\n");
  const output: string[] = [];
  let cursor = 0;

  for (const block of operation.blocks) {
    const anchor = block
      .filter((line) => line.kind !== "add")
      .map((line) => line.text);
    const matchIndex =
      anchor.length === 0
        ? cursor
        : findAnchorIndex(sourceLines, anchor, cursor);

    if (matchIndex < 0) {
      throw new Error(`Could not apply patch to ${operation.path}`);
    }

    output.push(...sourceLines.slice(cursor, matchIndex));
    cursor = matchIndex;

    for (const line of block) {
      if (line.kind === "context") {
        const currentLine = sourceLines[cursor];
        if (currentLine !== line.text) {
          throw new Error(`Context mismatch while patching ${operation.path}`);
        }
        output.push(currentLine);
        cursor += 1;
        continue;
      }

      if (line.kind === "remove") {
        if (sourceLines[cursor] !== line.text) {
          throw new Error(`Removal mismatch while patching ${operation.path}`);
        }
        cursor += 1;
        continue;
      }

      output.push(line.text);
    }
  }

  output.push(...sourceLines.slice(cursor));
  return output.join("\n");
}

function findAnchorIndex(
  sourceLines: string[],
  anchorLines: string[],
  startIndex: number,
): number {
  outer: for (let index = startIndex; index <= sourceLines.length - anchorLines.length; index += 1) {
    for (let offset = 0; offset < anchorLines.length; offset += 1) {
      const sourceLine = sourceLines[index + offset];
      const anchorLine = anchorLines[offset];
      if (sourceLine !== anchorLine) {
        continue outer;
      }
    }
    return index;
  }

  return -1;
}
