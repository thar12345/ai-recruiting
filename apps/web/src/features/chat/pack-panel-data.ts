import "server-only";

import {
  candidateInitials,
  loadAgentPackSuppression,
  loadCandidateDecisionSwitches,
  loadSourcingCardProfiles,
  loadSourcingPackFrame,
  loadSourcingRunResultsPage,
  sourcingCardsBandQuery,
  sourcingRequirementVerdict,
  type AgentSourcingPackRequirement,
} from "@provena/application";
import {
  candidateCompensationViewSchema,
  type CandidateCompensationView,
} from "@/features/roles/compensation-contract";
import type { Database } from "@provena/database";

import {
  packPanelDataSchema,
  packPanelPageSize,
  packPreviewSize,
  type PackPanelData,
  type PackPanelDecisionSwitch,
  type PackPanelRow,
  type PackPanelTab,
  type PackPreviewResponse,
} from "@/features/chat/pack-panel-contract";
import { readSourcingCardsPage } from "@/features/roles/sourcing-cards-data";
import type { SourcingResultsRowView } from "@/features/roles/sourcing-results-view-model";

type Actor = Readonly<{ authUserId: string; id: string }>;

export type PackPanelReadRefusal =
  "forbidden" | "not_found" | "not_ready" | "unavailable";

type PackRead<T> =
  | Readonly<{ data: T; ok: true }>
  | Readonly<{ ok: false; refusal: PackPanelReadRefusal }>;

export type PackPanelRead = PackRead<PackPanelData>;
export type PackPreviewRead = PackRead<PackPreviewResponse>;

const refused = (refusal: PackPanelReadRefusal) =>
  Object.freeze({ ok: false as const, refusal });

/** Project the same Role-scoped result order without sending candidate rows. */
export async function readPackPreview(
  database: Database,
  actor: Actor,
  input: Readonly<{ packId: string; roleId: string }>,
): Promise<PackPreviewRead> {
  const scope = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
    roleId: input.roleId,
  };
  const frame = await loadSourcingPackFrame(database, {
    ...scope,
    packId: input.packId,
  });
  if (!frame.ok) {
    return refused(
      frame.error.kind === "conflict" ? "not_ready" : frame.error.kind,
    );
  }
  const { pack } = frame;
  const readBand = (band: "match" | "near_miss") =>
    loadSourcingRunResultsPage(database, {
      ...scope,
      ...sourcingCardsBandQuery(band, 1, 25, "undecided"),
      runId: input.packId,
      strategyId: pack.threadId,
    });
  const [matches, nearMisses] = await Promise.all([
    pack.matches === 0 ? null : readBand("match"),
    pack.nearMisses === 0 ? null : readBand("near_miss"),
  ]);
  if (matches?.ok === false) return refused(matches.error.kind);
  if (nearMisses?.ok === false) return refused(nearMisses.error.kind);
  const rows = [...(matches?.rows ?? []), ...(nearMisses?.rows ?? [])];
  let faces: PackPreviewResponse["faces"] = [];
  if (rows.length > 0) {
    const suppression = await loadAgentPackSuppression(database, {
      ...scope,
      resultIds: rows.map((row) => row.resultId),
      runId: input.packId,
    });
    if (!suppression.ok) {
      return refused(
        suppression.error.kind === "conflict"
          ? "not_ready"
          : suppression.error.kind,
      );
    }
    const hidden = new Set(
      suppression.suppressedResultIds.map((id) => id.toLowerCase()),
    );
    const visible = rows
      .filter((row) => !hidden.has(row.resultId.toLowerCase()))
      .slice(0, packPreviewSize);
    if (visible.length > 0) {
      const photos = await loadSourcingCardProfiles(database, {
        ...scope,
        includeProfile: false,
        resultIds: visible.map((row) => row.resultId),
        runId: input.packId,
      });
      if (photos.outcome === "actor_forbidden") return refused("forbidden");
      if (
        photos.outcome === "role_not_found" ||
        photos.outcome === "run_not_found"
      )
        return refused("not_found");
      if (photos.outcome !== "loaded") return refused("unavailable");
      const photoById = new Map(
        photos.rows.map((face) => [face.resultId.toLowerCase(), face.photoUrl]),
      );
      faces = visible.map((row) => ({
        initials: candidateInitials(row.fullName),
        photoUrl: photoById.get(row.resultId.toLowerCase()) ?? null,
      }));
    }
  }
  return {
    data: {
      faces,
      matches: matches?.pagination.totalCount ?? pack.matches,
      nearMisses: nearMisses?.pagination.totalCount ?? pack.nearMisses,
    },
    ok: true,
  };
}

/** The same filters supply the tab rows and their totals. */
const tabQuery = {
  above_budget: { band: "all", review: "above_budget" },
  decided: { band: "all", review: "decided" },
  matches: { band: "match", review: "undecided" },
  near_misses: { band: "near_miss", review: "undecided" },
  previously_seen: { band: "all", review: "previously_seen" },
} as const;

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
 * PRO-527. Which decided rows can be changed to the other decision now. A card
 * is decided on its own row, or on the earlier row that holds a duplicate's
 * Candidacy, so each row is asked about the row its decision is stored on, in
 * that row's run. The database answers with the doors' own checks; a row it
 * does not call switchable, or whose decision it names differently from the
 * page, offers nothing. A read that fails, or is refused, offers no switch on
 * any row rather than taking the pack down.
 */
async function readDecisionSwitches(
  database: Database,
  identity: Readonly<{ actorAuthUserId: string; actorMemberId: string }>,
  input: Readonly<{
    packId: string;
    roleId: string;
    rows: readonly SourcingResultsRowView[];
  }>,
): Promise<ReadonlyMap<string, PackPanelDecisionSwitch>> {
  const targets = input.rows.flatMap((row) => {
    const review = row.review;
    if (review === null || review.decision === null) return [];
    return [
      {
        action: review.decision.action,
        cardResultId: row.resultId,
        resultId: review.decisionRow?.resultId ?? row.resultId,
        runId: review.decisionRow?.runId ?? input.packId,
      },
    ];
  });
  if (targets.length === 0) return new Map();
  try {
    const groups = [
      ...Map.groupBy(targets, (target) => target.runId.toLowerCase()).values(),
    ];
    const reads = await Promise.all(
      groups.map((group) =>
        loadCandidateDecisionSwitches(database, {
          ...identity,
          resultIds: [...new Set(group.map((target) => target.resultId))],
          roleId: input.roleId,
          runId: group[0]?.runId ?? input.packId,
        }),
      ),
    );
    const switches = new Map<string, PackPanelDecisionSwitch>();
    for (const [index, read] of reads.entries()) {
      if (read.outcome !== "loaded") return new Map();
      const byResult = new Map(
        read.rows.map((row) => [row.resultId.toLowerCase(), row]),
      );
      for (const target of groups[index] ?? []) {
        const switchRow = byResult.get(target.resultId.toLowerCase());
        if (
          switchRow === undefined ||
          !switchRow.switchable ||
          switchRow.action !== target.action
        )
          continue;
        switches.set(target.cardResultId, {
          action: switchRow.action,
          candidacyLockVersion: switchRow.candidacyLockVersion,
          reviewActionId: switchRow.reviewActionId,
        });
      }
    }
    return switches;
  } catch {
    return new Map();
  }
}

/**
 * One tab of a pack for the side panel: the pack's requirements, the tab's rows
 * with each requirement's verdict, every tab's count, which shown candidates are
 * suppressed now, and what the outreach suggestion counts. It reads stored state
 * through the Member- and Role-scoped doors and calls no provider. A refusal of
 * any door refuses the whole read, so the panel never draws half a pack; the one
 * exception is the read of which decided rows can be changed, whose failure
 * only withdraws that offer.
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

  const otherTotal = async (tab: PackPanelTab): Promise<number | null> => {
    if (input.tab === tab) return null;
    const query = tabQuery[tab];
    const result = await loadSourcingRunResultsPage(database, {
      ...identity,
      ...sourcingCardsBandQuery(query.band, 1, 25, query.review),
      roleId: input.roleId,
      runId: input.packId,
      strategyId: pack.threadId,
    });
    return result.ok ? result.pagination.totalCount : null;
  };

  const [
    active,
    matchesTotal,
    nearMissesTotal,
    previouslySeenTotal,
    decidedTotal,
    aboveBudgetTotal,
  ] = await Promise.all([
    readSourcingCardsPage(database, actor, {
      band,
      page: input.page,
      pageSize: packPanelPageSize,
      review,
      roleId: input.roleId,
      runId: input.packId,
      strategyId: pack.threadId,
    }),
    otherTotal("matches"),
    otherTotal("near_misses"),
    otherTotal("previously_seen"),
    otherTotal("decided"),
    otherTotal("above_budget"),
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
  const count = (tab: PackPanelTab, total: number | null) =>
    input.tab === tab ? active.pagination.totalCount : total;
  const matches = count("matches", matchesTotal);
  const nearMisses = count("near_misses", nearMissesTotal);
  const previouslySeen = count("previously_seen", previouslySeenTotal);
  const decided = count("decided", decidedTotal);
  const aboveBudget = count("above_budget", aboveBudgetTotal);
  if (
    matches === null ||
    nearMisses === null ||
    previouslySeen === null ||
    decided === null ||
    aboveBudget === null
  )
    return refused("unavailable");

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

  const decisionSwitches = await readDecisionSwitches(database, identity, {
    packId: input.packId,
    roleId: input.roleId,
    rows: active.rows,
  });
  const compensations = new Map<string, CandidateCompensationView>();
  let compensationPolicy: PackPanelData["compensationPolicy"] = null;
  try {
    const read = await database.loadCandidateCompensations({
      ...identity,
      roleId: input.roleId,
      resultIds: active.rows.map((row) => row.resultId),
      source: "regular",
    });
    if (read.outcome === "loaded") {
      for (const row of read.rows) {
        compensations.set(
          row.resultId,
          candidateCompensationViewSchema.parse({
            status: row.status,
            estimate: row.estimate,
            estimatedAt: row.estimatedAt,
          }),
        );
      }
    }
  } catch {
    // Compensation availability cannot withdraw an otherwise reviewable profile.
  }
  try {
    const policyRead = await database.loadSourcingCompensationPolicy({
      ...identity,
      roleId: input.roleId,
      runId: input.packId,
    });
    if (policyRead.outcome === "loaded") compensationPolicy = policyRead.policy;
  } catch {
    // A historical or unavailable budget cannot prevent a candidate decision.
  }

  // The schema is the browser's own, so what leaves here is what it accepts.
  const data = packPanelDataSchema.parse({
    compensationPolicy,
    asOfUtc: new Date().toISOString().slice(0, 10),
    counts: {
      decided,
      aboveBudget,
      matches,
      nearMisses,
      previouslySeen,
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
      compensation: compensations.get(row.resultId) ?? null,
      decisionSwitch: decisionSwitches.get(row.resultId) ?? null,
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
