import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { loadSourcingResultsPanelData } from "@/features/roles/sourcing-results/sourcing-results-data";
import {
  SourcingResultsPanel,
  SourcingSelectionNotFound,
} from "@/features/roles/sourcing-results/sourcing-results-panel";
import type { SourcingResultsSelection } from "@/features/roles/sourcing-results/sourcing-results-data";
import { SourcingLoadFailure } from "@/features/roles/strategy/sourcing-boundaries";

export async function SourcingResultsSlot({
  roleId,
  selection,
}: Readonly<{ roleId: string; selection: SourcingResultsSelection }>) {
  const state = await loadSourcingResultsPanelData(roleId, selection);
  if (state.status === "not_found") notFound();
  if (state.status === "selection_not_found") {
    return <SourcingSelectionNotFound roleId={roleId} />;
  }
  if (state.status === "unavailable") {
    return (
      <SourcingLoadFailure correlationId={state.correlationId} kind="surface" />
    );
  }
  const idempotencyKeys = Object.freeze(
    Object.fromEntries(
      state.panel.results
        .filter(
          (result) =>
            result.override !== null ||
            (result.enrichment !== null && result.enrichment.request !== null),
        )
        .map((result) => [result.resultId, randomUUID()]),
    ),
  );
  return (
    <SourcingResultsPanel
      idempotencyKeys={idempotencyKeys}
      state={state.panel}
    />
  );
}
