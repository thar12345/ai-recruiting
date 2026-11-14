import "server-only";

import {
  loadAgentPackSuppression,
  loadSourcingPackFrame,
  loadSourcingRunResultsPage,
  sourcingCardsBandQuery,
  sourcingRequirementVerdict,
  type AgentSourcingPackRequirement,
} from "@provena/application";
import type { Database } from "@provena/database";

import {
  packPanelDataSchema,
  packPanelPageSize,
  type PackPanelData,
  type PackPanelRow,
  type PackPanelTab,
} from "@/features/chat/pack-panel-contract";
import { readSourcingCardsPage } from "@/features/roles/sourcing-chat-cards-data";
import type { SourcingResultsRowView } from "@/features/roles/sourcing-results-view-model";

type Actor = Readonly<{ authUserId: string; id: string }>;

export type PackPanelReadRefusal =
  "forbidden" | "not_found" | "not_ready" | "unavailable";

export type PackPanelRead =
  | Readonly<{ data: PackPanelData; ok: true }>
  | Readonly<{ ok: false; refusal: PackPanelReadRefusal }>;

const refused = (refusal: PackPanelReadRefusal): PackPanelRead =>
  Object.freeze({ ok: false as const, refusal });

/** The band and decision filter each tab reads. Approved and Rejected read every
 * band of a run, because a decided candidate belongs to its tab whatever its
 * band. */
const tabQuery = {
  approved: { band: "all", review: "approved" },
  matches: { band: "match", review: "undecided" },
  near_misses: { band: "near_miss", review: "undecided" },
  rejected: { band: "all", review: "rejected" },
} as const satisfies Record<
  PackPanelTab,
  Readonly<{
    band: "all" | "match" | "near_miss";
    review: "approved" | "rejected" | "undecided";
  }>
>;

function verdictsOf(
  requirements: readonly AgentSourcingPackRequirement[],
  row: SourcingResultsRowView,
): PackPanelRow["verdicts"] {
  return requirements.map((requirement) => {
    const entry = row.checklistEvidence?.requirements.find(
      (candidate) => candidate.id === requirement.id,
    );
    return {
      requirementId: requirement.id,
      verdict:
        entry === undefined
          ? ("not_confirmed" as const)
          : sourcingRequirementVerdict(
              entry.status,
              entry.judgement?.verdict ?? null,
            ),
    };
  });
}

/**
 * One tab of a pack for the side panel: the pack's requirements, the tab's rows
 * with each requirement's verdict, every tab's count, which shown candidates are
 * suppressed now, and what the outreach suggestion counts. It reads stored state
 * through the Member- and Role-scoped doors and calls no provider. A refusal of
 * any door refuses the whole read, so the panel never draws half a pack.
 */
export async function readPackPanel(
  database: Database,
  actor: Actor,
  input: Readonly<{
    packId: string;
    page: number;
    roleId: string;
    tab: PackPanelTab;
  }>,
): Promise<PackPanelRead> {
  const identity = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const frame = await loadSourcingPackFrame(database, {
    ...identity,
    packId: input.packId,
    roleId: input.roleId,
  });
  if (!frame.ok) {
    switch (frame.error.kind) {
      case "forbidden":
        return refused("forbidden");
      case "not_found":
        return refused("not_found");
      case "conflict":
        return refused("not_ready");
      case "unavailable":
        return refused("unavailable");
    }
  }
  const { pack } = frame;
  const { band, review } = tabQuery[input.tab];

  // The count of the undecided candidates of a band that this tab does not read.
  const undecidedTotal = async (
    other: "match" | "near_miss",
  ): Promise<number | null> => {
    const result = await loadSourcingRunResultsPage(database, {
      ...identity,
      ...sourcingCardsBandQuery(other, 1, 25, "undecided"),
      roleId: input.roleId,
      runId: input.packId,
      strategyId: pack.threadId,
    });
    return result.ok ? result.pagination.totalCount : null;
  };

  const [active, matchesTotal, nearMissesTotal] = await Promise.all([
    readSourcingCardsPage(database, actor, {
      band,
      page: input.page,
      pageSize: packPanelPageSize,
      review,
      roleId: input.roleId,
      runId: input.packId,
      strategyId: pack.threadId,
    }),
    input.tab === "matches" ? Promise.resolve(null) : undecidedTotal("match"),
    input.tab === "near_misses"
      ? Promise.resolve(null)
      : undecidedTotal("near_miss"),
  ]);
  if (!active.ok) {
    return refused(
      active.refusal === "forbidden"
        ? "forbidden"
        : active.refusal === "not_found"
          ? "not_found"
          : "unavailable",
    );
  }
  const matches =
    input.tab === "matches" ? active.pagination.totalCount : matchesTotal;
  const nearMisses =
    input.tab === "near_misses"
      ? active.pagination.totalCount
      : nearMissesTotal;
  if (matches === null || nearMisses === null) return refused("unavailable");

  const suppression = await loadAgentPackSuppression(database, {
    ...identity,
    resultIds: active.rows.map((row) => row.resultId),
    roleId: input.roleId,
    runId: input.packId,
  });
  if (!suppression.ok) {
    return refused(
      suppression.error.kind === "forbidden"
        ? "forbidden"
        : suppression.error.kind === "not_found"
          ? "not_found"
          : "unavailable",
    );
  }

  // The schema is the browser's own, so what leaves here is what it accepts.
  const data = packPanelDataSchema.parse({
    asOfUtc: new Date().toISOString().slice(0, 10),
    counts: {
      approved: active.review.approvedCount,
      matches,
      nearMisses,
      rejected: active.review.rejectedCount,
    },
    outreach: {
      approvedCount: suppression.approvedCount,
      approvedSuppressedCount: suppression.approvedSuppressedCount,
    },
    packId: input.packId,
    pagination: active.pagination,
    requirements: pack.requirements.map((requirement) => ({
      id: requirement.id,
      label: requirement.label,
      protected: requirement.protected,
    })),
    review: active.review,
    roleId: input.roleId,
    rows: active.rows.map((row) => ({
      ...row,
      verdicts: verdictsOf(pack.requirements, row),
    })),
    run: {
      runNumber: pack.runNumber,
      source: pack.source,
      status: pack.status,
      threadNumber: pack.threadNumber,
    },
    suppressedResultIds: [...suppression.suppressedResultIds],
    tab: input.tab,
    threadId: pack.threadId,
  });
  return Object.freeze({ data, ok: true as const });
}
