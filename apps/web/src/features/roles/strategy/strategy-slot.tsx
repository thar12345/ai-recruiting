import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { loadStrategyExecutionPanelData } from "@/features/roles/strategy/strategy-execution-data";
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

  const executionState = await loadStrategyExecutionPanelData(roleId);

  return (
    <StrategyPanel
      approvalIdempotencyKey={randomUUID()}
      compatibilityIdempotencyKey={randomUUID()}
      editIdempotencyKey={randomUUID()}
      executionState={executionState}
      initialIdempotencyKey={randomUUID()}
      workspace={state.workspace}
    />
  );
}
