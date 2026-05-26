"use client";

import { startTransition, useState } from "react";
import { Button } from "@heroui/react";
import { useRouter } from "next/navigation";
import { apiBaseUrl } from "../lib/api";

type HandoffActionsProps = {
  handoffId: string;
  questions: string[];
};

export function HandoffActions({ handoffId, questions }: HandoffActionsProps) {
  const router = useRouter();
  const [response, setResponse] = useState(
    questions.length ? questions.map((question) => `- ${question}`).join("\n") : "",
  );
  const [loadingAction, setLoadingAction] = useState<"resolve" | "decline" | null>(null);

  async function resolveHandoff(resolved: boolean): Promise<void> {
    setLoadingAction(resolved ? "resolve" : "decline");
    try {
      await fetch(`${apiBaseUrl}/handoffs/${handoffId}/resolve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          resolved,
          respondedBy: "operator",
          response,
        }),
      });
      startTransition(() => router.refresh());
    } finally {
      setLoadingAction(null);
    }
  }

  return (
    <div className="mt-4 grid gap-3">
      <textarea
        className="min-h-28 rounded-2xl border border-white/10 bg-black/25 px-4 py-3 text-sm text-slate-100 outline-none transition focus:border-cyan-300/60"
        value={response}
        onChange={(event) => setResponse(event.target.value)}
      />
      <div className="flex gap-3">
        <Button
          variant="primary"
          className="bg-cyan-300 text-slate-950"
          isDisabled={loadingAction !== null}
          onPress={() => resolveHandoff(true)}
        >
          {loadingAction === "resolve" ? "Submitting..." : "Resume Task"}
        </Button>
        <Button
          variant="danger"
          isDisabled={loadingAction !== null}
          onPress={() => resolveHandoff(false)}
        >
          {loadingAction === "decline" ? "Declining..." : "Decline"}
        </Button>
      </div>
    </div>
  );
}
