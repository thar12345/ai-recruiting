"use client";

import { JobStatusCardView } from "@/features/chat/components/job-status-card-view";
import { toJobStatusModel } from "@/features/chat/job-watch-view-model";
import { useJobWatch } from "@/features/chat/runtime/job-watch-poller";

/**
 * The live status of the search a confirmed proposal started. It reads the
 * watch from the chat's one poller, so it advances with no reload and is already
 * right after one. A search with no watch (confirmed before watches existed)
 * draws nothing.
 */
export function JobStatusCard({ runId }: Readonly<{ runId: string }>) {
  const { halted, pending, watch } = useJobWatch(runId);
  if (watch === null && !pending) return null;
  return <JobStatusCardView halted={halted} model={toJobStatusModel(watch)} />;
}
