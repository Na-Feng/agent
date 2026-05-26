"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { apiBaseUrl } from "../lib/api";

type LiveRefreshProps = {
  initialEventVersion: number;
};

export function LiveRefresh({ initialEventVersion }: LiveRefreshProps) {
  const router = useRouter();
  const seenVersionRef = useRef(initialEventVersion);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    seenVersionRef.current = initialEventVersion;
  }, [initialEventVersion]);

  useEffect(() => {
    const eventSource = new EventSource(`${apiBaseUrl}/events/stream`);

    const onSnapshot = (event: MessageEvent<string>) => {
      try {
        const payload = JSON.parse(event.data) as { eventVersion?: number };
        const nextVersion = payload.eventVersion ?? 0;

        if (nextVersion <= seenVersionRef.current) {
          return;
        }

        seenVersionRef.current = nextVersion;
        if (refreshTimerRef.current) {
          clearTimeout(refreshTimerRef.current);
        }
        refreshTimerRef.current = setTimeout(() => {
          router.refresh();
        }, 200);
      } catch {
        // Ignore malformed snapshots.
      }
    };

    eventSource.addEventListener("snapshot", onSnapshot as EventListener);

    return () => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
      }
      eventSource.removeEventListener("snapshot", onSnapshot as EventListener);
      eventSource.close();
    };
  }, [router]);

  return null;
}
