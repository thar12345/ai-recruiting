"use client";

import { useEffect, useState } from "react";

import {
  roleBrainExtractionProgress,
  roleBrainStatusResponseSchema,
  type RoleBrainExtractionKind,
  type RoleBrainExtractionProgress,
} from "@/features/chat/role-brain-status-contract";
import {
  pollIntervalMilliseconds,
  pollingCeilingMilliseconds,
} from "@/lib/poll-schedule";

export type RoleBrainExtractionWatch =
  | RoleBrainExtractionProgress
  /** The poll ran to its ceiling, or the route did not answer as this build expects. */
  | Readonly<{ phase: "stalled" }>
  /** The route said the Member no longer sees the Role. */
  | Readonly<{ phase: "connection_lost" }>;

const extracting: RoleBrainExtractionWatch = Object.freeze({
  phase: "extracting",
});
const memberLostStatuses: ReadonlySet<number> = new Set([401, 403, 404]);

/**
 * Follows the extraction a transcript card started by asking the Role Brain
 * status route, every two seconds at first and less often as it goes on, while
 * the tab is visible. It stops at the first answer that is not "extracting":
 * done, failed, replaced by something newer, or one of its own two ways of
 * giving up. A server error or a network failure is tried again on the next
 * tick. `attempt` changes when the Member starts another extraction of the
 * same transcript, which restarts the watch.
 */
export function useRoleBrainExtractionWatch(
  watched: Readonly<{
    attempt: number;
    kind: RoleBrainExtractionKind;
    roleId: string;
    transcriptId: string;
  }> | null,
): RoleBrainExtractionWatch {
  const roleId = watched?.roleId ?? null;
  const transcriptId = watched?.transcriptId ?? null;
  const kind = watched?.kind ?? null;
  const attempt = watched?.attempt ?? 0;
  // An answer belongs to the attempt that asked for it, so another attempt
  // starts again from "extracting" without any reset.
  const watchKey = `${String(attempt)}|${kind ?? ""}|${roleId ?? ""}|${transcriptId ?? ""}`;
  const [answer, setAnswer] = useState<Readonly<{
    key: string;
    watch: RoleBrainExtractionWatch;
  }> | null>(null);

  useEffect(() => {
    if (roleId === null || transcriptId === null || kind === null) return;

    let polledMilliseconds = 0;
    let stopped = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();

    const finish = (next: RoleBrainExtractionWatch) => {
      stopped = true;
      clearTimeout(timer);
      setAnswer({ key: watchKey, watch: next });
    };

    const tick = async () => {
      if (stopped || inFlight) return;
      if (document.visibilityState !== "visible") return;
      if (polledMilliseconds >= pollingCeilingMilliseconds) {
        finish({ phase: "stalled" });
        return;
      }
      polledMilliseconds += pollIntervalMilliseconds(polledMilliseconds);
      inFlight = true;
      try {
        const response = await fetch(`/api/roles/${roleId}/role-brain/status`, {
          cache: "no-store",
          credentials: "same-origin",
          redirect: "manual",
          signal: controller.signal,
        });
        if (stopped) return;
        if (response.status >= 500) return;
        if (!response.ok) {
          finish(
            memberLostStatuses.has(response.status) ||
              response.type === "opaqueredirect"
              ? { phase: "connection_lost" }
              : { phase: "stalled" },
          );
          return;
        }
        const parsed = roleBrainStatusResponseSchema.safeParse(
          await response.json(),
        );
        if (stopped) return;
        if (!parsed.success) {
          // Not the contract this build reads, as when a deploy lands between
          // the card and the route.
          finish({ phase: "stalled" });
          return;
        }
        const progress = roleBrainExtractionProgress(parsed.data, {
          kind,
          transcriptId,
        });
        if (progress.phase !== "extracting") finish(progress);
      } catch {
        // A network failure, or a body that is not JSON, is tried again.
      } finally {
        inFlight = false;
      }
    };

    const arm = () => {
      timer = setTimeout(() => {
        void tick();
        if (!stopped) arm();
      }, pollIntervalMilliseconds(polledMilliseconds));
    };
    arm();

    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [kind, roleId, transcriptId, watchKey]);

  return answer !== null && answer.key === watchKey ? answer.watch : extracting;
}
