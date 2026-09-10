import { notFound } from "next/navigation";

import { loadSourcingRunHistoryData } from "@/features/roles/sourcing-results/sourcing-run-history-data";
import { SourcingRunHistoryPanel } from "@/features/roles/sourcing-results/sourcing-run-history-panel";
import { SourcingLoadFailure } from "@/features/roles/strategy/sourcing-boundaries";

export async function SourcingRunHistorySlot({
  roleId,
  selectedRunId,
}: Readonly<{ roleId: string; selectedRunId: string | null }>) {
  const state = await loadSourcingRunHistoryData(roleId);
  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    return (
      <SourcingLoadFailure correlationId={state.correlationId} kind="history" />
    );
  }
  return (
    <SourcingRunHistoryPanel
      history={state.history}
      selectedRunId={selectedRunId}
    />
  );
}
