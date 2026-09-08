import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { SourcingRunPanel } from "@/features/roles/sourcing-run/sourcing-run-panel";
import { loadSourcingRunPanelData } from "@/features/roles/sourcing-run/sourcing-run-data";
import { SourcingLoadFailure } from "@/features/roles/strategy/sourcing-boundaries";

export async function SourcingRunSlot({
  roleId,
}: Readonly<{ roleId: string }>) {
  const state = await loadSourcingRunPanelData(roleId);
  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    return (
      <SourcingLoadFailure correlationId={state.correlationId} kind="run" />
    );
  }
  return (
    <SourcingRunPanel
      activationIdempotencyKey={randomUUID()}
      initialState={state.panel}
      roleId={roleId}
      runIdempotencyKey={randomUUID()}
    />
  );
}
