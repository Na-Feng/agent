"use client";

import { startTransition, useState } from "react";
import { Button } from "@heroui/react";
import { useRouter } from "next/navigation";
import { apiBaseUrl } from "../lib/api";

type ApprovalActionsProps = {
  approvalId: string;
};

export function ApprovalActions({ approvalId }: ApprovalActionsProps) {
  const router = useRouter();
  const [loadingAction, setLoadingAction] = useState<"approve" | "reject" | null>(null);

  async function resolveApproval(approved: boolean): Promise<void> {
    setLoadingAction(approved ? "approve" : "reject");

    try {
      await fetch(`${apiBaseUrl}/approvals/${approvalId}/resolve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          approved,
          approvedBy: "operator",
        }),
      });

      startTransition(() => {
        router.refresh();
      });
    } finally {
      setLoadingAction(null);
    }
  }

  return (
    <div className="flex gap-2">
      <Button
        size="sm"
        variant="primary"
        className="bg-emerald-400 text-slate-950"
        isDisabled={loadingAction !== null}
        onPress={() => resolveApproval(true)}
      >
        {loadingAction === "approve" ? "Approving..." : "Approve"}
      </Button>
      <Button
        size="sm"
        variant="danger"
        isDisabled={loadingAction !== null}
        onPress={() => resolveApproval(false)}
      >
        {loadingAction === "reject" ? "Rejecting..." : "Reject"}
      </Button>
    </div>
  );
}
