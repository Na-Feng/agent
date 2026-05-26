"use client";

import { startTransition, useState } from "react";
import { Button } from "@heroui/react";
import { useRouter } from "next/navigation";
import { apiBaseUrl } from "../lib/api";

type TaskActionsProps = {
  taskId: string;
  status: string;
};

export function TaskActions({ taskId, status }: TaskActionsProps) {
  const router = useRouter();
  const [loadingAction, setLoadingAction] = useState<"cancel" | "retry" | null>(null);

  async function cancelTask(): Promise<void> {
    setLoadingAction("cancel");
    try {
      await fetch(`${apiBaseUrl}/tasks/${taskId}/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ cancelledBy: "operator" }),
      });
      startTransition(() => router.refresh());
    } finally {
      setLoadingAction(null);
    }
  }

  async function retryTask(): Promise<void> {
    setLoadingAction("retry");
    try {
      await fetch(`${apiBaseUrl}/tasks/${taskId}/retry`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ retriedBy: "operator" }),
      });
      startTransition(() => router.refresh());
    } finally {
      setLoadingAction(null);
    }
  }

  const canCancel = !["completed", "cancelled"].includes(status);
  const canRetry = ["failed", "blocked", "cancelled", "awaiting-human", "awaiting-approval"].includes(status);

  return (
    <div className="flex flex-wrap gap-3">
      <Button
        variant="secondary"
        isDisabled={!canRetry || loadingAction !== null}
        onPress={retryTask}
      >
        {loadingAction === "retry" ? "Retrying..." : "Retry Task"}
      </Button>
      <Button
        variant="danger"
        isDisabled={!canCancel || loadingAction !== null}
        onPress={cancelTask}
      >
        {loadingAction === "cancel" ? "Cancelling..." : "Cancel Task"}
      </Button>
    </div>
  );
}
