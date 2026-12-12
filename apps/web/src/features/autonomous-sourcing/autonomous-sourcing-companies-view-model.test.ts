import type {
  AutonomousSourcingExclusion,
  AutonomousSourcingExclusionsView,
  AutonomousSourcingTargetListBuildView,
  AutonomousSourcingTargetListClientStage,
  AutonomousSourcingTargetListCompany,
  AutonomousSourcingTargetListView,
  LoadAutonomousSourcingTargetListBuildPortResult,
  LoadAutonomousSourcingTargetMarketSignalsPortResult,
} from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  addedCompanyOutcomeOf,
  toAutonomousSourcingBuildPanelView,
  toAutonomousSourcingCompaniesView as projectCompaniesView,
} from "./autonomous-sourcing-companies-view-model";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const seen = new Date("2026-11-20T10:00:00Z");

function company(
  overrides: Partial<AutonomousSourcingTargetListCompany> = {},
): AutonomousSourcingTargetListCompany {
  return {
    approval: { approvedCount: 0, decidedCount: 0 },
    domain: "aurora.example.test",
    excluded: false,
    identified: true,
    lastSearch: null,
    lockVersion: 4,
    name: "Aurora Pay",
    pinned: false,
    position: 1,
    sources: [{ group: "mentioned", lastSeenAt: seen, reason: "Aurora Pay" }],
    stage: null,
    status: "queued",
    statusReason: null,
    targetCompanyId: id(1),
    ...overrides,
  };
}

function clientStage(
  overrides: Partial<AutonomousSourcingTargetListClientStage> = {},
): AutonomousSourcingTargetListClientStage {
  return {
    fundingTotalUsd: 12_000_000,
    growthBasisPoints: 18_000,
    headcount: 20,
    latestRound: "series_a",
    source: "provider",
    ...overrides,
  };
}

function listView(
  companies: readonly AutonomousSourcingTargetListCompany[],
  overrides: Partial<AutonomousSourcingTargetListView> = {},
): AutonomousSourcingTargetListView {
  return {
    approvalRule: { maxApprovalPercent: 10, minDecisions: 10 },
    clientName: "Warp",
    clientStage: clientStage(),
    companies,
    cycleNumber: 2,
    enabled: true,
    pauseReason: null,
    truncated: false,
    ...overrides,
  };
}

const noExclusions: AutonomousSourcingExclusionsView = {
  exclusions: [],
  matches: [],
  truncated: false,
};
const noBuild: LoadAutonomousSourcingTargetListBuildPortResult = {
  build: null,
  outcome: "loaded",
  refresh: { allowed: true, blocker: null },
};
const noMarket: LoadAutonomousSourcingTargetMarketSignalsPortResult = {
  companies: [],
  outcome: "loaded",
};
const toAutonomousSourcingCompaniesView = (
  list: AutonomousSourcingTargetListView,
  exclusions: AutonomousSourcingExclusionsView = noExclusions,
  build: LoadAutonomousSourcingTargetListBuildPortResult | null = noBuild,
  market: LoadAutonomousSourcingTargetMarketSignalsPortResult | null = noMarket,
) => projectCompaniesView(list, exclusions, build, market);

function build(
  overrides: Partial<AutonomousSourcingTargetListBuildView> = {},
): AutonomousSourcingTargetListBuildView {
  return {
    aiCostMicroUsd: 190_000,
    buildId: id(70),
    completedAt: new Date("2026-11-21T10:05:00Z"),
    counts: {
      added: 2,
      confirmed: 3,
      exclusionsAdded: 1,
      exclusionsSkipped: 2,
      merged: 1,
      notChecked: 1,
      notConfirmed: 2,
      recommended: 7,
      uncertain: 1,
    },
    cycleStartOutcome: "opened",
    errorCode: null,
    exaCostMicroUsd: 28_000,
    requestedAt: new Date("2026-11-21T10:00:00Z"),
    status: "completed",
    triggerKind: "switch_on",
    ...overrides,
  };
}
const loadedBuild = (
  value: AutonomousSourcingTargetListBuildView | null,
  refresh: Extract<
    LoadAutonomousSourcingTargetListBuildPortResult,
    { outcome: "loaded" }
  >["refresh"] = { allowed: true, blocker: null },
): LoadAutonomousSourcingTargetListBuildPortResult => ({
  build: value,
  outcome: "loaded",
  refresh,
});

function exclusion(
  overrides: Partial<AutonomousSourcingExclusion> = {},
): AutonomousSourcingExclusion {
  return {
    createdAt: new Date("2026-11-20T11:00:00Z"),
    createdByName: "Active Member",
    displayName: "Partner Co",
    domain: null,
    exclusionId: id(50),
    kind: "member_added",
    liftable: true,
    lockVersion: 3,
    matchedCount: 1,
    note: "No poaching agreement",
    origin: "member",
    ...overrides,
  };
}

const statusOf = (value: AutonomousSourcingTargetListCompany) =>
  toAutonomousSourcingCompaniesView(listView([value])).companies[0]?.status;

describe("toAutonomousSourcingCompaniesView", () => {
  it("keeps the door's order and carries each company's text, group, pin and lock version", () => {
    const projected = toAutonomousSourcingCompaniesView(
      listView([
        company({ pinned: true }),
        company({
          domain: null,
          lockVersion: 0,
          name: "Quill Data",
          position: 2,
          sources: [
            { group: "mentioned", lastSeenAt: seen, reason: "Quill Data" },
            {
              group: "recommended",
              lastSeenAt: seen,
              reason: "Recommended for payments depth",
            },
          ],
          targetCompanyId: id(2),
        }),
      ]),
    );

    expect(projected.companies.map((entry) => entry.name)).toEqual([
      "Aurora Pay",
      "Quill Data",
    ]);
    expect(projected.companies[0]).toMatchObject({
      domain: "aurora.example.test",
      lockVersion: 4,
      pinned: true,
      position: 1,
      removed: false,
      sources: [{ group: "mentioned", reason: "Aurora Pay" }],
      targetCompanyId: id(1),
    });
    expect(projected.companies[1]?.sources).toEqual([
      { group: "mentioned", reason: "Quill Data" },
      { group: "recommended", reason: "Recommended for payments depth" },
    ]);
    expect(projected.emptyKey).toBeNull();
    expect(projected.cycleNumber).toBe(2);
    expect(Object.isFrozen(projected.companies)).toBe(true);
    expect(Object.isFrozen(projected.companies[0])).toBe(true);
    expect(Object.isFrozen(projected.companies[1]?.sources)).toBe(true);
  });

  it("does not leak the source times or the pause reason into the view", () => {
    const projected = toAutonomousSourcingCompaniesView(
      listView([company()], { pauseReason: "queue_full" }),
    );
    expect(Object.keys(projected).sort()).toEqual([
      "approvalRule",
      "buildPanel",
      "client",
      "companies",
      "cycleNumber",
      "emptyKey",
      "enabled",
      "exclusions",
      "marketAvailable",
      "truncated",
    ]);
    expect(
      Object.keys(projected.companies[0]?.sources[0] ?? {}).sort(),
    ).toEqual(["group", "reason"]);
  });

  describe("status", () => {
    const empty = {
      aboveReason: null,
      cycleNumber: null,
      profilesFound: null,
      reason: null,
    };

    it("reads a removed company as removed whatever else it holds", () => {
      expect(
        statusOf(
          company({
            excluded: true,
            lastSearch: {
              cycleNumber: 1,
              profilesFound: 5,
              settledAt: seen,
              status: "persisted",
            },
          }),
        ),
      ).toEqual({ ...empty, key: "removed" });
    });

    it("carries the removal as a flag the row menu reads, and never for a company still listed", () => {
      const projected = toAutonomousSourcingCompaniesView(
        listView([
          company({ excluded: true }),
          company({ position: 2, targetCompanyId: id(2) }),
        ]),
      );
      expect(projected.companies.map((entry) => entry.removed)).toEqual([
        true,
        false,
      ]);
    });

    it.each(["not_found", "dropped"] as const)(
      "reads a %s company as not identified with its reason",
      (status) => {
        expect(
          statusOf(
            company({
              identified: false,
              status,
              statusReason: "no_match",
            }),
          ),
        ).toEqual({ ...empty, key: "notIdentified", reason: "no_match" });
      },
    );

    it("reads a company dropped for low approval as its own status, not as not identified", () => {
      expect(
        statusOf(
          company({
            approval: { approvedCount: 0, decidedCount: 10 },
            status: "dropped",
            statusReason: "low_approval",
          }),
        ),
      ).toEqual({ ...empty, key: "droppedLowApproval" });
    });

    it.each([
      "above_client",
      "above_client_growth_unknown",
      "above_client_by_funding",
    ] as const)(
      "reads a company dropped as %s as stronger than the client, with how",
      (statusReason) => {
        expect(statusOf(company({ status: "dropped", statusReason }))).toEqual({
          ...empty,
          aboveReason: statusReason,
          key: "droppedAboveClient",
        });
      },
    );

    it("reads a company held for its size as its own status, and one the Members rejected as too strong", () => {
      expect(
        statusOf(company({ status: "dropped", statusReason: "stage_unknown" })),
      ).toEqual({ ...empty, key: "droppedStageUnknown" });
      expect(
        statusOf(
          company({ status: "dropped", statusReason: "too_strong_rejects" }),
        ),
      ).toEqual({ ...empty, key: "droppedTooStrong" });
    });

    it("reads a removed company as removed even when the stage rule dropped it", () => {
      expect(
        statusOf(
          company({
            excluded: true,
            status: "dropped",
            statusReason: "above_client",
          }),
        ),
      ).toEqual({ ...empty, key: "removed" });
    });

    it("reads a removed or excluded company as that even when it was dropped for low approval", () => {
      expect(
        statusOf(
          company({
            excluded: true,
            status: "dropped",
            statusReason: "low_approval",
          }),
        ),
      ).toEqual({ ...empty, key: "removed" });
    });

    it("keeps a not identified company's missing reason as null", () => {
      expect(
        statusOf(company({ identified: false, status: "not_found" })),
      ).toEqual({ ...empty, key: "notIdentified" });
    });

    it("reads a company still waiting for its lookup as awaiting lookup", () => {
      expect(
        statusOf(company({ identified: false, status: "pending_lookup" })),
      ).toEqual({ ...empty, key: "awaitingLookup" });
    });

    it.each(["queued", "searching", "exhausted"] as const)(
      "reads an identified %s company with no search as not searched",
      (status) => {
        expect(statusOf(company({ status }))).toEqual({
          ...empty,
          key: "notSearched",
        });
      },
    );

    it("reads a search that was never sent as not searched", () => {
      expect(
        statusOf(
          company({
            lastSearch: {
              cycleNumber: 2,
              profilesFound: 0,
              settledAt: seen,
              status: "not_sent",
            },
          }),
        ),
      ).toEqual({ ...empty, key: "notSearched" });
    });

    it.each(["planned", "dispatched"] as const)(
      "reads a %s search as in progress, with its cycle",
      (status) => {
        expect(
          statusOf(
            company({
              lastSearch: {
                cycleNumber: 2,
                profilesFound: 0,
                settledAt: null,
                status,
              },
            }),
          ),
        ).toEqual({ ...empty, cycleNumber: 2, key: "searching" });
      },
    );

    it("reads a persisted search as searched, with its cycle and profile count", () => {
      expect(
        statusOf(
          company({
            lastSearch: {
              cycleNumber: 2,
              profilesFound: 12,
              settledAt: seen,
              status: "persisted",
            },
          }),
        ),
      ).toEqual({
        aboveReason: null,
        cycleNumber: 2,
        key: "searched",
        profilesFound: 12,
        reason: null,
      });
    });

    it.each(["failed", "ambiguous"] as const)(
      "reads a %s search as failed, with its cycle",
      (status) => {
        expect(
          statusOf(
            company({
              lastSearch: {
                cycleNumber: 1,
                profilesFound: 0,
                settledAt: seen,
                status,
              },
            }),
          ),
        ).toEqual({ ...empty, cycleNumber: 1, key: "searchFailed" });
      },
    );
  });

  describe("empty key", () => {
    it("names why there is nothing to list", () => {
      expect(
        toAutonomousSourcingCompaniesView(listView([], { cycleNumber: null }))
          .emptyKey,
      ).toBe("none");
      expect(
        toAutonomousSourcingCompaniesView(listView([], { cycleNumber: 1 }))
          .emptyKey,
      ).toBe("noCompanies");
    });

    it("lets autonomous sourcing being off win over the other reasons", () => {
      for (const cycleNumber of [null, 1]) {
        expect(
          toAutonomousSourcingCompaniesView(
            listView([], { cycleNumber, enabled: false }),
          ).emptyKey,
        ).toBe("off");
      }
    });

    it("is null whenever a company is listed, even with the switch off", () => {
      expect(
        toAutonomousSourcingCompaniesView(
          listView([company()], { enabled: false }),
        ).emptyKey,
      ).toBeNull();
    });
  });

  it("carries the switch, the cycle and the truncation flag through", () => {
    const projected = toAutonomousSourcingCompaniesView(
      listView([company()], { enabled: false, truncated: true }),
    );
    expect(projected.enabled).toBe(false);
    expect(projected.truncated).toBe(true);
  });

  describe("exclusions", () => {
    const empty = {
      aboveReason: null,
      cycleNumber: null,
      profilesFound: null,
      reason: null,
    };

    it("marks a company an exclusion covers and carries the reason the row words", () => {
      const projected = toAutonomousSourcingCompaniesView(
        listView([
          company(),
          company({ name: "Quill Data", position: 2, targetCompanyId: id(2) }),
        ]),
        {
          exclusions: [exclusion()],
          matches: [{ exclusionId: id(50), targetCompanyId: id(2) }],
          truncated: false,
        },
      );
      expect(projected.companies.map((entry) => entry.excludedBy)).toEqual([
        null,
        { kind: "member_added", note: "No poaching agreement" },
      ]);
      expect(projected.companies[1]?.status).toEqual({
        ...empty,
        key: "excludedByRule",
      });
      expect(projected.companies[1]?.removed).toBe(false);
      expect(projected.companies[0]?.status.key).toBe("notSearched");
    });

    it("reads a removed company as removed first, and keeps both flags", () => {
      const projected = toAutonomousSourcingCompaniesView(
        listView([company({ excluded: true })]),
        {
          exclusions: [exclusion({ kind: "client_self", note: null })],
          matches: [{ exclusionId: id(50), targetCompanyId: id(1) }],
          truncated: false,
        },
      );
      expect(projected.companies[0]).toMatchObject({
        excludedBy: { kind: "client_self", note: null },
        removed: true,
        status: { key: "removed" },
      });
    });

    it("reads an excluded company as excluded before it reads as not identified", () => {
      const projected = toAutonomousSourcingCompaniesView(
        listView([
          company({
            identified: false,
            status: "not_found",
            statusReason: "no_match",
          }),
        ]),
        {
          exclusions: [exclusion()],
          matches: [{ exclusionId: id(50), targetCompanyId: id(1) }],
          truncated: false,
        },
      );
      expect(projected.companies[0]?.status.key).toBe("excludedByRule");
    });

    it("carries every exclusion as a serialisable row, in the door's order", () => {
      const projected = toAutonomousSourcingCompaniesView(listView([]), {
        exclusions: [
          exclusion({
            createdByName: null,
            displayName: "Synthetic Client",
            domain: "client.example.test",
            exclusionId: id(51),
            kind: "client_self",
            liftable: false,
            note: null,
            origin: "system",
          }),
          exclusion(),
        ],
        matches: [],
        truncated: true,
      });
      expect(projected.exclusions).toEqual({
        exclusions: [
          {
            createdAt: "2026-11-20T11:00:00.000Z",
            createdByName: null,
            displayName: "Synthetic Client",
            domain: "client.example.test",
            exclusionId: id(51),
            kind: "client_self",
            liftable: false,
            lockVersion: 3,
            note: null,
          },
          {
            createdAt: "2026-11-20T11:00:00.000Z",
            createdByName: "Active Member",
            displayName: "Partner Co",
            domain: null,
            exclusionId: id(50),
            kind: "member_added",
            liftable: true,
            lockVersion: 3,
            note: "No poaching agreement",
          },
        ],
        truncated: true,
      });
      expect(Object.isFrozen(projected.exclusions.exclusions)).toBe(true);
      expect(Object.isFrozen(projected.exclusions.exclusions[0])).toBe(true);
    });

    it("reads a company as excluded when its exclusion fell off a cut-off list", () => {
      const projected = toAutonomousSourcingCompaniesView(
        listView([company()]),
        {
          exclusions: [],
          matches: [{ exclusionId: id(77), targetCompanyId: id(1) }],
          truncated: true,
        },
      );
      expect(projected.companies[0]?.excludedBy).toEqual({
        kind: "member_added",
        note: null,
      });
      expect(projected.companies[0]?.status.key).toBe("excludedByRule");
    });

    it("keeps the exclusion list when no company is listed", () => {
      const projected = toAutonomousSourcingCompaniesView(
        listView([], { cycleNumber: null, enabled: false }),
        { exclusions: [exclusion()], matches: [], truncated: false },
      );
      expect(projected.emptyKey).toBe("off");
      expect(projected.exclusions.exclusions).toHaveLength(1);
    });
  });
});

describe("a company a Member added", () => {
  const member = (overrides: Partial<AutonomousSourcingTargetListCompany>) =>
    company({
      identified: false,
      sources: [
        {
          group: "member",
          lastSeenAt: seen,
          reason: "Stripe Payments (stripe.example.test)",
        },
      ],
      status: "pending_lookup",
      ...overrides,
    });
  const view = (value: AutonomousSourcingTargetListCompany) =>
    toAutonomousSourcingCompaniesView(listView([value], { cycleNumber: null }))
      .companies[0]!;

  it("is marked as added by a Member, and no other company is", () => {
    expect(view(member({})).addedByMember).toBe(true);
    expect(view(company()).addedByMember).toBe(false);
    expect(
      view(
        company({
          sources: [
            { group: "market", lastSeenAt: seen, reason: "Hiring in London" },
          ],
        }),
      ).addedByMember,
    ).toBe(false);
  });

  it("reads as waiting while its check is pending", () => {
    expect(view(member({})).status).toMatchObject({ key: "awaitingLookup" });
  });

  it("lists a Role with no cycle that holds only Member companies, with no empty state", () => {
    const projected = toAutonomousSourcingCompaniesView(
      listView([member({})], { cycleNumber: null }),
    );
    expect(projected.emptyKey).toBeNull();
    expect(projected.cycleNumber).toBeNull();
    expect(projected.companies).toHaveLength(1);
  });

  describe("approval", () => {
    const projectOne = (value: AutonomousSourcingTargetListCompany) =>
      toAutonomousSourcingCompaniesView(listView([value])).companies[0]!;

    it("carries the counts and the drop rule the policy sets", () => {
      const projected = toAutonomousSourcingCompaniesView(
        listView(
          [company({ approval: { approvedCount: 3, decidedCount: 8 } })],
          { approvalRule: { maxApprovalPercent: 20, minDecisions: 5 } },
        ),
      );
      expect(projected.companies[0]?.approval).toEqual({
        approvedCount: 3,
        decidedCount: 8,
        pinnedBelowBar: false,
      });
      expect(projected.approvalRule).toEqual({
        maxApprovalPercent: 20,
        minDecisions: 5,
      });
    });

    it("flags a pinned company below the bar, and neither an unpinned one nor a pinned one at the bar", () => {
      expect(
        projectOne(
          company({
            approval: { approvedCount: 0, decidedCount: 10 },
            pinned: true,
          }),
        ).approval.pinnedBelowBar,
      ).toBe(true);
      expect(
        projectOne(
          company({
            approval: { approvedCount: 0, decidedCount: 10 },
            pinned: false,
          }),
        ).approval.pinnedBelowBar,
      ).toBe(false);
      expect(
        projectOne(
          company({
            approval: { approvedCount: 1, decidedCount: 10 },
            pinned: true,
          }),
        ).approval.pinnedBelowBar,
      ).toBe(false);
      expect(
        projectOne(
          company({
            approval: { approvedCount: 0, decidedCount: 9 },
            pinned: true,
          }),
        ).approval.pinnedBelowBar,
      ).toBe(false);
    });
  });

  describe("addedCompanyOutcomeOf", () => {
    const outcome = (value: AutonomousSourcingTargetListCompany) =>
      addedCompanyOutcomeOf(view(value));

    it("is pending before the list holds the company and while its check runs", () => {
      expect(addedCompanyOutcomeOf(undefined)).toBe("pending");
      expect(outcome(member({}))).toBe("pending");
    });

    it.each([
      ["no_match", "notFound"],
      ["lookup_interrupted", "uncertain"],
      ["lookup_ambiguous", "ambiguous"],
      ["lookup_failed", "couldntCheck"],
      ["query_refused", "refused"],
      ["duplicate_company", "duplicate"],
    ] as const)("says %s as %s", (statusReason, expected) => {
      expect(
        outcome(
          member({
            status:
              statusReason === "duplicate_company" ? "dropped" : "not_found",
            statusReason,
          }),
        ),
      ).toBe(expected);
    });

    it("is confirmed for a company the engine dropped for low approval, because its check succeeded", () => {
      expect(
        outcome(
          member({
            identified: true,
            status: "dropped",
            statusReason: "low_approval",
          }),
        ),
      ).toBe("confirmed");
    });

    it("is confirmed once the company can be searched, whatever its search did", () => {
      for (const status of ["queued", "searching", "exhausted"] as const) {
        expect(outcome(member({ identified: true, status }))).toBe("confirmed");
      }
    });

    it("says a company a Member removed or an exclusion covers is neither, whatever its check found", () => {
      expect(
        outcome(member({ excluded: true, identified: true, status: "queued" })),
      ).toBe("removed");
      const covered = toAutonomousSourcingCompaniesView(
        listView([member({ identified: true, status: "queued" })], {
          cycleNumber: null,
        }),
        {
          exclusions: [exclusion({ displayName: "Stripe Payments" })],
          matches: [{ exclusionId: id(50), targetCompanyId: id(1) }],
          truncated: false,
        },
      ).companies[0]!;
      expect(addedCompanyOutcomeOf(covered)).toBe("excluded");
    });
  });
});

describe("the build panel", () => {
  it("reads a finished build as counts and ISO times, with uncertain names counted as not confirmed", () => {
    const panel = toAutonomousSourcingBuildPanelView(loadedBuild(build()));
    expect(panel).toEqual({
      build: {
        completedAt: "2026-11-21T10:05:00.000Z",
        counts: {
          added: 2,
          excluded: 1,
          merged: 1,
          notChecked: 1,
          notConfirmed: 3,
        },
        cycleStartOutcome: "opened",
        errorCode: null,
        key: "built",
        requestedAt: "2026-11-21T10:00:00.000Z",
      },
      refresh: { allowed: true, blocker: null },
      status: "loaded",
    });
  });

  it("reads a queued, researching and confirming build as running, and a failed one with its code", () => {
    for (const status of ["queued", "researching", "confirming"] as const) {
      expect(
        toAutonomousSourcingBuildPanelView(
          loadedBuild(
            build({ completedAt: null, cycleStartOutcome: null, status }),
          ),
        ),
      ).toMatchObject({ build: { completedAt: null, key: "running" } });
    }
    expect(
      toAutonomousSourcingBuildPanelView(
        loadedBuild(
          build({
            cycleStartOutcome: "no_target_companies",
            errorCode: "prompt_unavailable",
            status: "failed",
          }),
        ),
      ),
    ).toMatchObject({
      build: {
        cycleStartOutcome: "no_target_companies",
        errorCode: "prompt_unavailable",
        key: "failed",
      },
    });
  });

  it("carries the Refresh state, and reads a Role with no build", () => {
    expect(
      toAutonomousSourcingBuildPanelView(
        loadedBuild(null, { allowed: false, blocker: "monthly_cap_reached" }),
      ),
    ).toEqual({
      build: null,
      refresh: { allowed: false, blocker: "monthly_cap_reached" },
      status: "loaded",
    });
  });

  it("reads a failed read and a refusal as unavailable, never as no build", () => {
    expect(toAutonomousSourcingBuildPanelView(null)).toEqual({
      status: "unavailable",
    });
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      expect(toAutonomousSourcingBuildPanelView({ outcome })).toEqual({
        status: "unavailable",
      });
    }
  });

  it("names an empty list by the build: building, failed, or the cycle's own state", () => {
    const empty = (
      read: LoadAutonomousSourcingTargetListBuildPortResult | null,
      overrides: Partial<AutonomousSourcingTargetListView> = {},
    ) =>
      toAutonomousSourcingCompaniesView(
        listView([], overrides),
        noExclusions,
        read,
      ).emptyKey;
    expect(
      empty(
        loadedBuild(
          build({
            completedAt: null,
            cycleStartOutcome: null,
            status: "researching",
          }),
        ),
      ),
    ).toBe("building");
    expect(
      empty(
        loadedBuild(build({ errorCode: "provider_timeout", status: "failed" })),
      ),
    ).toBe("buildFailed");
    expect(empty(loadedBuild(build()), { cycleNumber: 1 })).toBe("noCompanies");
    expect(empty(loadedBuild(null), { cycleNumber: null })).toBe("none");
    expect(empty(null, { cycleNumber: null })).toBe("none");
    // The switch wins over every build, and a list with companies has no empty key.
    expect(
      empty(
        loadedBuild(
          build({
            completedAt: null,
            cycleStartOutcome: null,
            status: "queued",
          }),
        ),
        { enabled: false },
      ),
    ).toBe("off");
    expect(
      toAutonomousSourcingCompaniesView(
        listView([company()]),
        noExclusions,
        loadedBuild(
          build({
            completedAt: null,
            cycleStartOutcome: null,
            status: "queued",
          }),
        ),
      ).emptyKey,
    ).toBeNull();
  });
});

describe("the stage of each company and of the client", () => {
  const stage = {
    fundingTotalUsd: 90_000_000,
    growthBasisPoints: 25_000,
    headcount: 900,
    latestRound: "series_c",
  };

  it("names the client and carries its figures, growth as a ratio", () => {
    const projected = toAutonomousSourcingCompaniesView(listView([company()]));
    expect(projected.client).toEqual({
      name: "Warp",
      stage: {
        fundingUsd: 12_000_000,
        growthRatio: 1.8,
        headcount: 20,
        round: "series_a",
      },
    });
  });

  it("carries an unknown client stage as null, never as zeros", () => {
    const projected = toAutonomousSourcingCompaniesView(
      listView([company()], { clientStage: null }),
    );
    expect(projected.client.stage).toBeNull();
    const nothing = toAutonomousSourcingCompaniesView(
      listView([company()], {
        clientStage: clientStage({
          fundingTotalUsd: null,
          growthBasisPoints: null,
          headcount: null,
          latestRound: null,
        }),
      }),
    );
    expect(nothing.client.stage).toBeNull();
  });

  it("carries a company's figures and leaves a company with none as null", () => {
    const projected = toAutonomousSourcingCompaniesView(
      listView([
        company({ stage }),
        company({ position: 2, stage: null, targetCompanyId: id(2) }),
        company({
          position: 3,
          stage: {
            fundingTotalUsd: null,
            growthBasisPoints: null,
            headcount: null,
            latestRound: null,
          },
          targetCompanyId: id(3),
        }),
      ]),
    );
    expect(projected.companies.map((entry) => entry.stage)).toEqual([
      {
        fundingUsd: 90_000_000,
        growthRatio: 2.5,
        headcount: 900,
        round: "series_c",
      },
      null,
      null,
    ]);
  });

  it("says a pinned company the rule would drop is searched anyway, and only then", () => {
    const projected = toAutonomousSourcingCompaniesView(
      listView([
        company({ pinned: true, stage }),
        company({
          pinned: true,
          position: 2,
          stage: { ...stage, headcount: 10, growthBasisPoints: 100 },
          targetCompanyId: id(2),
        }),
        company({ pinned: false, position: 3, stage, targetCompanyId: id(3) }),
        company({
          pinned: true,
          position: 4,
          stage: null,
          targetCompanyId: id(4),
        }),
      ]),
    );
    expect(projected.companies.map((entry) => entry.pinnedAboveClient)).toEqual(
      [true, false, false, false],
    );
    const unknownClient = toAutonomousSourcingCompaniesView(
      listView([company({ pinned: true, stage })], { clientStage: null }),
    );
    expect(unknownClient.companies[0]?.pinnedAboveClient).toBe(false);
  });

  it("tells a Member whose added company is stronger than the client so, and nothing else for the other reasons", () => {
    const outcome = (
      statusReason: AutonomousSourcingTargetListCompany["statusReason"],
    ) => {
      const projected = toAutonomousSourcingCompaniesView(
        listView([
          company({
            sources: [
              { group: "member", lastSeenAt: seen, reason: "Aurora Pay" },
            ],
            status: "dropped",
            statusReason,
          }),
        ]),
      );
      return addedCompanyOutcomeOf(projected.companies[0]);
    };
    expect(outcome("above_client")).toBe("aboveClient");
    expect(outcome("above_client_growth_unknown")).toBe("aboveClient");
    expect(outcome("above_client_by_funding")).toBe("aboveClient");
    expect(outcome("stage_unknown")).toBe("confirmed");
    expect(outcome("too_strong_rejects")).toBe("confirmed");
  });
});

describe("the market of each company", () => {
  const matchedMarket = {
    liveSignalCount: 1,
    marketCompanyId: id(901),
    score: { opennessScore: 30, scoredOn: "2026-11-23", state: "current" },
    signals: [
      {
        functionKey: null,
        kind: "layoffs",
        occurredOn: "2026-11-13",
        origin: "news_research",
        publisher: "news.example.test",
        signalId: id(902),
        sourceUrl: "https://news.example.test/story",
        strength: "high",
      },
    ],
    signalsTruncated: false,
    trackingStatus: "tracked",
  } as const;

  it("gives each company the cell the read named for its target id", () => {
    const projected = toAutonomousSourcingCompaniesView(
      listView([
        company(),
        company({ position: 2, targetCompanyId: id(2) }),
        company({ position: 3, targetCompanyId: id(3) }),
      ]),
      noExclusions,
      noBuild,
      {
        companies: [
          { market: matchedMarket, targetCompanyId: id(1) },
          { market: null, targetCompanyId: id(2) },
        ],
        outcome: "loaded",
      },
    );

    expect(projected.marketAvailable).toBe(true);
    expect(projected.companies.map((entry) => entry.market.status)).toEqual([
      "matched",
      "untracked",
      "unavailable",
    ]);
    expect(projected.companies[0]?.market).toMatchObject({
      marketCompanyId: id(901),
      summary: { score: 30 },
    });
  });

  it.each([
    ["no read", null],
    ["a refusal", { outcome: "actor_forbidden" as const }],
  ])(
    "leaves every company unavailable and the page marked for %s",
    (_name, read) => {
      const projected = toAutonomousSourcingCompaniesView(
        listView([company()]),
        noExclusions,
        noBuild,
        read,
      );

      expect(projected.marketAvailable).toBe(false);
      expect(projected.companies[0]?.market).toEqual({ status: "unavailable" });
    },
  );
});
