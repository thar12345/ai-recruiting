import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { StrategyPanel } from "@/features/roles/strategy/strategy-panel";
import { SourcingLoadFailure } from "@/features/roles/strategy/sourcing-boundaries";
import { loadStrategyWorkspaceData } from "@/features/roles/strategy/strategy-workspace-data";

export async function StrategySlot({ roleId }: Readonly<{ roleId: string }>) {
  const state = await loadStrategyWorkspaceData(roleId);

  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    return (
      <SourcingLoadFailure
        correlationId={state.correlationId}
        kind="strategy"
      />
    );
  }

  return (
    <StrategyPanel
      approvalIdempotencyKey={randomUUID()}
      editIdempotencyKey={randomUUID()}
      initialIdempotencyKey={randomUUID()}
      workspace={state.workspace}
    />
  );
}
