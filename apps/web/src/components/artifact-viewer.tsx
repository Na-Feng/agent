"use client";

import { useState } from "react";
import { Button, Card } from "@heroui/react";
import type { Artifact } from "@agent/contracts";
import { fetchArtifactContent, getArtifactDownloadUrl } from "../lib/api";

type ArtifactViewerProps = {
  artifacts: Artifact[];
};

export function ArtifactViewer({ artifacts }: ArtifactViewerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [content, setContent] = useState<string>("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openArtifact(artifact: Artifact): Promise<void> {
    setSelectedId(artifact.id);
    setIsLoading(true);
    setError(null);

    try {
      const result = await fetchArtifactContent(artifact.id);
      setContent(result.content);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Failed to load artifact.");
      setContent("");
    } finally {
      setIsLoading(false);
    }
  }

  const selectedArtifact = artifacts.find((artifact) => artifact.id === selectedId) ?? null;
  const selectedLines = content.split(/\r?\n/);

  return (
    <div className="grid gap-6 lg:grid-cols-[0.95fr_1.05fr]">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-separate border-spacing-y-3">
          <thead>
            <tr className="text-left text-xs uppercase tracking-[0.22em] text-slate-300/70">
              <th className="pb-2">Kind</th>
              <th className="pb-2">Summary</th>
              <th className="pb-2">Open</th>
            </tr>
          </thead>
          <tbody>
            {artifacts.map((artifact) => (
              <tr key={artifact.id} className="rounded-2xl bg-slate-950/40">
                <td className="rounded-l-2xl px-4 py-4 align-top">{artifact.kind}</td>
                <td className="px-4 py-4 align-top text-sm text-slate-200/75">
                  {artifact.summary}
                </td>
                <td className="rounded-r-2xl px-4 py-4 align-top">
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      isDisabled={isLoading && selectedId === artifact.id}
                      onPress={() => openArtifact(artifact)}
                    >
                      {isLoading && selectedId === artifact.id ? "Loading..." : "Open"}
                    </Button>
                    <a
                      href={getArtifactDownloadUrl(artifact.id)}
                      className="inline-flex items-center rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-slate-200 transition hover:bg-white/10"
                    >
                      Download
                    </a>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Card className="border border-white/10 bg-slate-950/40">
        <Card.Header className="flex flex-col items-start gap-2">
          <p className="text-xs uppercase tracking-[0.24em] text-cyan-200/70">
            Artifact Content
          </p>
          <h3 className="font-[family-name:var(--font-space)] text-xl text-white">
            {selectedArtifact?.kind ?? "Select an artifact"}
          </h3>
        </Card.Header>
        <Card.Content className="min-h-[22rem]">
          {error ? (
            <p className="text-sm text-rose-300">{error}</p>
          ) : selectedArtifact ? (
            <div className="grid gap-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs uppercase tracking-[0.2em] text-slate-300/60">
                  {selectedArtifact.contentType}
                </p>
                <a
                  href={getArtifactDownloadUrl(selectedArtifact.id)}
                  className="inline-flex items-center rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-slate-200 transition hover:bg-white/10"
                >
                  Download file
                </a>
              </div>
              {selectedArtifact.kind.includes("diff") ? (
                <pre className="overflow-auto rounded-2xl border border-white/10 bg-black/30 p-4 font-mono text-xs leading-6 text-slate-100">
                  {selectedLines.map((line, index) => {
                    const className = line.startsWith("+")
                      ? "text-emerald-300"
                      : line.startsWith("-")
                        ? "text-rose-300"
                        : line.startsWith("@@")
                          ? "text-cyan-300"
                          : "text-slate-100";
                    return (
                      <div key={`${selectedArtifact.id}-line-${index}`} className={className}>
                        {line}
                      </div>
                    );
                  })}
                </pre>
              ) : selectedArtifact.kind.includes("stdout") ||
                selectedArtifact.kind.includes("stderr") ? (
                <pre className="overflow-auto rounded-2xl border border-white/10 bg-black/30 p-4 font-mono text-xs leading-6 text-slate-100">
                  {content}
                </pre>
              ) : selectedArtifact.contentType === "application/json" ? (
                <pre className="overflow-auto rounded-2xl border border-white/10 bg-black/30 p-4 font-mono text-xs leading-6 text-cyan-100">
                  {formatJson(content)}
                </pre>
              ) : (
                <pre className="overflow-auto rounded-2xl border border-white/10 bg-black/30 p-4 font-mono text-xs leading-6 text-slate-100">
                  {content}
                </pre>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-300/70">
              Pick an artifact to inspect the underlying diff, log, or generated JSON.
            </p>
          )}
        </Card.Content>
      </Card>
    </div>
  );
}

function formatJson(content: string): string {
  try {
    return JSON.stringify(JSON.parse(content), null, 2);
  } catch {
    return content;
  }
}
