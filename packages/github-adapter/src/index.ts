import { Octokit } from "octokit";
import { runCommand } from "@agent/command-runner";

type PushBranchInput = {
  owner: string;
  repo: string;
  branchName: string;
  cwd?: string;
  remoteName?: string;
};

type CreatePullRequestInput = {
  owner: string;
  repo: string;
  base: string;
  head: string;
  title: string;
  body: string;
};

type CreateCommentInput = {
  owner: string;
  repo: string;
  targetNumber: number;
  body: string;
};

export class GithubAdapter {
  private readonly octokit?: Octokit;

  private readonly token?: string;

  constructor(token = process.env.GITHUB_TOKEN) {
    this.token = token;
    if (token) {
      this.octokit = new Octokit({ auth: token });
    }
  }

  isConfigured(): boolean {
    return Boolean(this.octokit);
  }

  getRepositoryCloneUrl(owner: string, repo: string): string {
    return `https://github.com/${owner}/${repo}.git`;
  }

  getAuthenticatedRepositoryUrl(owner: string, repo: string): string | undefined {
    if (!this.token) {
      return undefined;
    }

    return `https://x-access-token:${encodeURIComponent(this.token)}@github.com/${owner}/${repo}.git`;
  }

  getPreferredRepositoryUrl(owner: string, repo: string): string {
    return this.getAuthenticatedRepositoryUrl(owner, repo) ?? this.getRepositoryCloneUrl(owner, repo);
  }

  maskRemoteUrl(url: string): string {
    return url.replace(/x-access-token:[^@]+@/i, "x-access-token:***@");
  }

  async pushBranch(input: PushBranchInput): Promise<{ branchName: string; remoteRef: string }> {
    const remoteRef = `refs/heads/${input.branchName}`;
    if (!this.octokit) {
      return {
        branchName: input.branchName,
        remoteRef,
      };
    }

    if (input.cwd) {
      const remoteName = input.remoteName ?? "origin";
      await runCommand(`git push -u ${remoteName} ${input.branchName}`, {
        cwd: input.cwd,
        timeoutMs: 120_000,
      });
    }

    return {
      branchName: input.branchName,
      remoteRef,
    };
  }

  async createPullRequest(input: CreatePullRequestInput): Promise<{ url: string; pullRequestNumber: number }> {
    if (!this.octokit) {
      return {
        url: `https://github.com/${input.owner}/${input.repo}/pull/mock`,
        pullRequestNumber: 0,
      };
    }

    const result = await this.octokit.request("POST /repos/{owner}/{repo}/pulls", input);
    return {
      url: result.data.html_url,
      pullRequestNumber: result.data.number,
    };
  }

  async createComment(input: CreateCommentInput): Promise<{ commentId: number; url: string }> {
    if (!this.octokit) {
      return {
        commentId: 0,
        url: `https://github.com/${input.owner}/${input.repo}/issues/${input.targetNumber}#issuecomment-mock`,
      };
    }

    const result = await this.octokit.request("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", {
      owner: input.owner,
      repo: input.repo,
      issue_number: input.targetNumber,
      body: input.body,
    });

    return {
      commentId: result.data.id,
      url: result.data.html_url,
    };
  }
}
