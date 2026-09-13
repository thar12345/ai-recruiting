import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  activate: vi.fn(),
  cancelRun: vi.fn(),
  closeRun: vi.fn(),
  refresh: vi.fn(),
  request: vi.fn(),
  retryMissing: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("@/features/roles/sourcing-run/sourcing-run-actions", () => ({
  activateRoleForSourcingAction: mocks.activate,
  cancelSourcingRunAction: mocks.cancelRun,
  closeSourcingRunWithFailuresAction: mocks.closeRun,
  requestSourcingRunAction: mocks.request,
  retrySourcingRunMissingAction: mocks.retryMissing,
}));
vi.mock("@/features/roles/strategy/strategy-pool-probe-actions", () => ({
  estimateStrategyPoolSizeAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import type { SourcingRunRouteProgress } from "@provena/contracts/browser";

import type { SourcingRunPanelState } from "./sourcing-run-state";
import { SourcingRunPanel } from "./sourcing-run-panel";

const exactStrategy = Object.freeze({
  approvalId: "00000000-0000-4000-8000-000000000001",
  companyBrainVersionId: "00000000-0000-4000-8000-000000000002",
  companyId: "00000000-0000-4000-8000-000000000003",
  contentChecksum: "a".repeat(64),
  criteriaSchemaVersion: 1 as const,
  filtersSchemaVersion: 3 as const,
  groundingChecksum: "b".repeat(64),
  mappingContractId:
    "crust-person-search-2025-11-01.strategy-filters-v3" as const,
  roleBrainVersionId: "00000000-0000-4000-8000-000000000004",
  strategyId: "00000000-0000-4000-8000-000000000005",
  strategyRootLockVersion: 7,
  strategyVersionId: "00000000-0000-4000-8000-000000000006",
});

function state(
  overrides: Partial<
    Extract<SourcingRunPanelState["controls"], { status: "loaded" }>
  > = {},
): SourcingRunPanelState {
  return Object.freeze({
    controls: Object.freeze({
      cohortCompanySearchMilliCredits: 0,
      exactStrategy,
      executionAvailable: true,
      scoringReservationMilliUsdPerCandidate: 176,
      feedback: { outcome: "first_crust_run" as const },
      roleActive: true,
      roleLockVersion: 3,
      status: "loaded" as const,
      ...overrides,
    }),
    policy: Object.freeze({
      batchSizes: Object.freeze([100, 200, 300, 400, 500]),
      defaultBatchSize: 300,
      searchMilliCreditsPerProfile: 30,
    }),
    routes: Object.freeze({ status: "none" as const }),
    summary: Object.freeze({
      controls: null,
      run: null,
      status: "loaded" as const,
    }),
  });
}

function routeProgress(
  ordinal: number,
  overrides: Partial<SourcingRunRouteProgress> = {},
): SourcingRunRouteProgress {
  return Object.freeze({
    allocation: null,
    attemptCount: 1,
    childId: "core_ic",
    cohort: null,
    cohortPlan: null,
    kind: "filtered" as const,
    duplicateAcrossRoutesCount: 0,
    ingestedCount: 170,
    ingestionState: "completed" as const,
    intent: "Core NYC ICs",
    query: null,
    retrievalFitCounts: null,
    ordinal,
    probeObservedAt: "2026-09-08T17:00:00.000Z",
    probeTotalCount: 14_065,
    providerTotalCount: 14_070,
    quarantinedCount: 10,
    replacementAuthorized: false,
    requestedLimit: 180,
    returnedCount: 180,
    searchState: "succeeded" as const,
    share: 60,
    sort: "profile_updated" as const,
    ...overrides,
  });
}

function stateWithRun(
  status: "partially_completed" | "queued" = "queued",
): SourcingRunPanelState {
  const partial = status === "partially_completed";
  return Object.freeze({
    ...state(),
    summary: Object.freeze({
      controls: Object.freeze({
        canCancel: true,
        canCloseWithFailures: partial,
        expectedCompletionRevision: partial ? 1 : 0,
        expectedGeneration: 2,
        expectedProgressChecksum: "d".repeat(64),
        retryMissing: partial
          ? Object.freeze({
              quote: Object.freeze({
                additionalScoringMilliUsd: 352,
                additionalSearchMilliCredits: 0,
                evaluationReplacementCount: 2,
                quoteChecksum: "e".repeat(64),
                retainedUnknownScoringMilliUsd: 176,
                retainedUnknownSearchMilliCredits: 0,
                searchReplacementRequired: false,
              }),
              status: "eligible" as const,
            })
          : Object.freeze({
              eligibility: "no_missing_work" as const,
              status: "ineligible" as const,
            }),
      }),
      run: Object.freeze({
        completedAt: null,
        completion: partial
          ? Object.freeze({
              completedAt: "2026-09-08T18:10:00.000Z",
              countsChecksum: "c".repeat(64),
              kind: "partial_results_retained" as const,
              revision: 1,
            })
          : null,
        cost: Object.freeze({
          scoring: Object.freeze({
            authorizedMilliUsd: 52_800,
            measuredMilliUsd: 35_024,
            reservedMilliUsd: 176,
            unknownMaximumMilliUsd: 176,
          }),
          search: Object.freeze({
            authorizedMilliCredits: 9_000,
            measuredMilliCredits: 8_700,
            unknownMaximumMilliCredits: 0,
          }),
        }),
        countsProvisional: true,
        createdAt: "2026-09-08T18:00:00.000Z",
        currentReviewability: Object.freeze({
          qualified: 77,
          reviewable: 190,
          suppressedSinceCompletion: 3,
        }),
        failed: partial,
        failureCode: partial ? "provider_timeout" : null,
        netNewCount: 250,
        progress: Object.freeze({
          distinctResults: 298,
          eligible: 250,
          exclusions: Object.freeze({
            duplicate: 6,
            identityConflict: 2,
            recentContact: 10,
            suppressed: 5,
            total: 23,
          }),
          limitedEvidence: 4,
          manualReview: 3,
          newlySurfaced: 250,
          qualified: 80,
          quarantined: 2,
          returned: 300,
          scoring: Object.freeze({
            cancelled: 0,
            deadLettered: 1,
            failed: 3,
            pending: 47,
            processing: 1,
            succeeded: 199,
          }),
          tier1: 50,
          tier2: 80,
          tier3: 69,
        }),
        progressChecksum: "d".repeat(64),
        qualifiedCount: 80,
        requestedBatchSize: 300,
        returnedCount: 300,
        runId: "00000000-0000-4000-8000-000000000010",
        runNumber: 1,
        startedAt: "2026-09-08T18:01:00.000Z",
        status,
        workGeneration: 2,
      }),
      status: "loaded" as const,
    }),
  });
}

function renderPanel(initialState: SourcingRunPanelState = state()) {
  return renderWithIntl(
    <SourcingRunPanel
      activationIdempotencyKey="00000000-0000-4000-8000-000000000007"
      cancelIdempotencyKey="00000000-0000-4000-8000-000000000011"
      closeIdempotencyKey="00000000-0000-4000-8000-000000000012"
      initialState={initialState}
      retryIdempotencyKey="00000000-0000-4000-8000-000000000013"
      roleId="00000000-0000-4000-8000-000000000008"
      runIdempotencyKey="00000000-0000-4000-8000-000000000009"
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.activate.mockResolvedValue({ status: "idle" });
  mocks.cancelRun.mockResolvedValue({ status: "idle" });
  mocks.closeRun.mockResolvedValue({ status: "idle" });
  mocks.request.mockResolvedValue({ status: "idle" });
  mocks.retryMissing.mockResolvedValue({ status: "idle" });
});

describe("SourcingRunPanel", () => {
  it("opens explicit Draft activation when Run execution is unavailable", () => {
    renderPanel(state({ executionAvailable: false, roleActive: false }));

    fireEvent.click(screen.getByRole("button", { name: "Review activation" }));

    expect(
      screen.getByRole("dialog", { name: "Activate Role for sourcing" }),
    ).toBeVisible();
    expect(
      (screen.getByLabelText("Reviewed time zone") as HTMLInputElement).value,
    ).toMatch(/^(?:UTC|[A-Za-z_]+\/[A-Za-z_]+)$/u);
    expect(screen.getByRole("button", { name: "Activate Role" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Request run" }),
    ).not.toBeInTheDocument();
  });

  it("defaults to 300 and shows the honest credit preview before confirmation", () => {
    renderPanel();

    expect(
      screen.getByRole("combobox", { name: "Requested batch" }),
    ).toHaveTextContent("300 profiles");
    expect(
      screen.getByText("Search reservation: up to 9 Crust credits."),
    ).toBeVisible();
    expect(
      screen.getByText(/Maximum scoring reservation: 52\.80 USD/u),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Review run request" }));
    expect(
      screen.getByRole("dialog", { name: "Request this sourcing run?" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Request run" })).toBeEnabled();
  });

  it("includes the company cohort Company Search ceiling in the reservation", () => {
    renderPanel(state({ cohortCompanySearchMilliCredits: 150 }));

    const reservation =
      "Search reservation: up to 9.15 Crust credits, including up to 0.15 for company cohort Searches and their person-pool counts.";
    expect(screen.getByText(reservation)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Review run request" }));
    expect(
      within(
        screen.getByRole("dialog", { name: "Request this sourcing run?" }),
      ).getByText(reservation),
    ).toBeVisible();
  });

  it("offers an identifier-only pool-size estimate for the exact approved Strategy", () => {
    renderPanel();

    const estimate = screen.getByRole("button", {
      name: "Estimate pool size",
    });
    const form = estimate.closest("form");
    expect(
      Array.from(form?.querySelectorAll("input") ?? [], (input) => input.name)
        .filter(Boolean)
        .sort(),
    ).toEqual(["roleId", "strategyVersionId"]);
    expect(form?.querySelector('[name="strategyVersionId"]')).toHaveValue(
      exactStrategy.strategyVersionId,
    );
  });

  it("keeps request disabled when the execution policy is unavailable", () => {
    renderPanel(state({ executionAvailable: false }));

    expect(
      screen.getByRole("button", { name: "Review run request" }),
    ).toBeDisabled();
    expect(screen.getByText("Run execution unavailable")).toBeVisible();
  });

  it("shows the real pending row and refreshes only while unobstructed", () => {
    vi.useFakeTimers();
    renderPanel(stateWithRun());

    expect(screen.getByText("Run 1")).toBeVisible();
    expect(screen.getByText("Queued")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Run already pending" }),
    ).toBeDisabled();

    act(() => vi.advanceTimersByTime(5_000));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it("renders durable progress, separate cost ledgers, and current reviewability", () => {
    renderPanel(stateWithRun("partially_completed"));

    expect(screen.getByText("Generation 2")).toBeVisible();
    expect(screen.getByText("Revision 1")).toBeVisible();
    expect(
      screen.getByText(
        "300 returned · 298 distinct · 250 eligible · 250 surfaced · 2 quarantined · 23 excluded",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "199 scored · 1 processing · 47 pending · 3 failed · 1 retries exhausted · 0 cancelled",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "190 reviewable now · 77 currently qualified · 3 suppressed since completion",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Search: 8,700 measured · 9,000 authorized milli-credits",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Scoring: 35,024 actual · 176 reserved · 52,800 authorized milli-USD",
      ),
    ).toBeVisible();
    expect(screen.getByText(/unknown or timed-out outcome/u)).toBeVisible();
  });

  it("renders each retrieval route's persisted progress in one table", () => {
    renderPanel(
      Object.freeze({
        ...stateWithRun("partially_completed"),
        routes: Object.freeze({
          routes: Object.freeze([
            routeProgress(0),
            routeProgress(1, {
              attemptCount: 1,
              childId: "active_movers",
              duplicateAcrossRoutesCount: 0,
              ingestedCount: 0,
              ingestionState: null,
              intent: "Active movers",
              probeObservedAt: null,
              probeTotalCount: null,
              providerTotalCount: null,
              quarantinedCount: 0,
              replacementAuthorized: true,
              requestedLimit: 120,
              returnedCount: null,
              searchState: "refused",
              share: 40,
              sort: "recently_changed_jobs",
            }),
          ]),
          status: "loaded" as const,
        }),
      }),
    );

    const table = screen.getByRole("table", {
      name: "Retrieval routes for this run",
    });
    const rows = within(table).getAllByRole("row");
    expect(
      within(rows[0]!)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([
      "Route",
      "Intent",
      "Order",
      "Share",
      "Profile limit",
      "Pool estimate at request",
      "Provider total",
      "Returned",
      "Ingested",
      "Found by an earlier route",
      "Search fit",
      "Status",
    ]);
    expect(rows[1]).toHaveTextContent("Route 1");
    expect(rows[1]).toHaveTextContent("Recently updated profiles first");
    expect(rows[1]).toHaveTextContent("14,065");
    expect(rows[1]).toHaveTextContent("Search complete");
    expect(rows[2]).toHaveTextContent("Active movers");
    expect(rows[2]).toHaveTextContent("Recent job changers first");
    expect(rows[2]).toHaveTextContent("40%");
    expect(rows[2]).toHaveTextContent("Not recorded");
    expect(rows[2]).toHaveTextContent("Search refused");
    expect(rows[2]).toHaveTextContent("Replacement authorized");
  });

  it("shows a ranked route's query and its Search fit tiers beside a filtered route", () => {
    renderPanel(
      Object.freeze({
        ...stateWithRun(),
        routes: Object.freeze({
          routes: Object.freeze([
            routeProgress(0),
            routeProgress(1, {
              childId: "ranked_core",
              intent: "Most relevant engineers",
              kind: "ranked" as const,
              query: "Staff Software Engineer distributed systems",
              requestedLimit: 100,
              retrievalFitCounts: Object.freeze({
                possible: 20,
                strong: 70,
                unreported: 1,
                weak: 9,
              }),
              returnedCount: 100,
              share: 40,
              sort: null,
            }),
          ]),
          status: "loaded" as const,
        }),
      }),
    );

    const rows = within(
      screen.getByRole("table", { name: "Retrieval routes for this run" }),
    ).getAllByRole("row");
    expect(
      within(rows[0]!)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toContain("Search fit");
    expect(rows[1]).toHaveTextContent("Recently updated profiles first");
    expect(rows[1]).toHaveTextContent("Not ranked");
    expect(rows[2]).toHaveTextContent("Ranked by relevance");
    expect(rows[2]).toHaveTextContent(
      "To “Staff Software Engineer distributed systems”",
    );
    expect(rows[2]).toHaveTextContent(
      "70 strong · 20 possible · 9 weak · 1 without a tier",
    );
  });

  it("shows a cohort route's released share and the route that received it", () => {
    renderPanel(
      Object.freeze({
        ...stateWithRun("partially_completed"),
        routes: Object.freeze({
          routes: Object.freeze([
            routeProgress(0, {
              allocation: {
                cohortPoolTotal: null,
                effectiveLimit: 90,
                emptyPoolCause: null,
                minimumLimit: 25,
                personPoolTotal: null,
                plannedLimit: 60,
                reason: "received_share",
                routeOrdinal: 0,
              },
              requestedLimit: 60,
            }),
            routeProgress(1, {
              allocation: {
                cohortPoolTotal: null,
                effectiveLimit: 0,
                emptyPoolCause: null,
                minimumLimit: 25,
                personPoolTotal: 0,
                plannedLimit: 30,
                reason: "released_empty_pool",
                routeOrdinal: 1,
              },
              attemptCount: 0,
              childId: "competitor_alumni",
              cohort: {
                companies: [
                  { companyName: "Synthetic Rival", headcountTotal: 400 },
                ],
                companyCount: 1,
                outcome: "resolved",
                providerTotalCount: 1,
                refusalCode: null,
              },
              cohortPlan: {
                companyLimit: 6,
                employment: "recently_left",
                leftWithinMonths: 12,
              },
              ingestedCount: 0,
              ingestionState: null,
              intent: "Recently left a competitor",
              kind: "company_cohort",
              providerTotalCount: null,
              quarantinedCount: 0,
              requestedLimit: 30,
              returnedCount: null,
              searchState: "released",
              share: 30,
            }),
          ]),
          status: "loaded" as const,
        }),
      }),
    );

    const rows = within(
      screen.getByRole("table", { name: "Retrieval routes for this run" }),
    ).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("90 (planned 60)");
    expect(rows[1]).toHaveTextContent(
      "Received 30 profiles from a company-first route that could not fill its share.",
    );
    expect(rows[2]).toHaveTextContent("0 (planned 30)");
    expect(rows[2]).toHaveTextContent(
      "The matched companies had 0 people for this search, so this route's 30 profiles went to the other routes.",
    );
    expect(rows[2]).toHaveTextContent("Share moved to other routes");
  });

  it("says a released recently-left cohort's filters excluded the people its cohort counted", () => {
    renderPanel(
      Object.freeze({
        ...stateWithRun("partially_completed"),
        routes: Object.freeze({
          routes: Object.freeze([
            routeProgress(0, {
              allocation: {
                cohortPoolTotal: null,
                effectiveLimit: 100,
                emptyPoolCause: null,
                minimumLimit: 10,
                personPoolTotal: null,
                plannedLimit: 70,
                reason: "received_share",
                routeOrdinal: 0,
              },
              requestedLimit: 70,
              share: 70,
            }),
            routeProgress(1, {
              allocation: {
                cohortPoolTotal: 57,
                effectiveLimit: 0,
                emptyPoolCause: "template_excludes_cohort",
                minimumLimit: 10,
                personPoolTotal: 0,
                plannedLimit: 30,
                reason: "released_empty_pool",
                routeOrdinal: 1,
              },
              childId: "competitor_alumni",
              cohortPlan: {
                companyLimit: 6,
                employment: "recently_left",
                leftWithinMonths: 12,
              },
              intent: "Recently left a competitor",
              kind: "company_cohort",
              requestedLimit: 30,
              searchState: "released",
              share: 30,
            }),
          ]),
          status: "loaded" as const,
        }),
      }),
    );

    const rows = within(
      screen.getByRole("table", { name: "Retrieval routes for this run" }),
    ).getAllByRole("row");
    expect(rows[2]).toHaveTextContent(
      "57 people left the matched companies in the last 12 months, but this route's filters matched 0 of them, so its 30 profiles went to the other routes.",
    );
    expect(
      screen.queryByText("Route limits don’t follow the shares"),
    ).not.toBeInTheDocument();
  });

  it("warns when a run's planned route limits do not follow its shares", () => {
    renderPanel(
      Object.freeze({
        ...stateWithRun("partially_completed"),
        routes: Object.freeze({
          routes: Object.freeze(
            [35, 30, 15, 20].map((share, ordinal) =>
              routeProgress(ordinal, { requestedLimit: 25, share }),
            ),
          ),
          status: "loaded" as const,
        }),
      }),
    );

    expect(
      screen.getByText("Route limits don’t follow the shares"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "This run planned 25, 25, 25, and 25 profiles for shares of 35%, 30%, 15%, and 20%. The route minimum or a ranked route’s 100-profile cap moved them from the split by share alone, 35, 30, 15, and 20.",
      ),
    ).toBeInTheDocument();
  });

  it("renders a company-first route's plan and frozen cohort without provider identities", () => {
    renderPanel(
      Object.freeze({
        ...stateWithRun("partially_completed"),
        routes: Object.freeze({
          routes: Object.freeze([
            routeProgress(0),
            routeProgress(1, {
              childId: "competitor_alumni",
              cohort: {
                companies: [
                  { companyName: "Synthetic Rival", headcountTotal: 400 },
                  { companyName: null, headcountTotal: null },
                ],
                companyCount: 2,
                outcome: "resolved",
                providerTotalCount: 7,
                refusalCode: null,
              },
              cohortPlan: {
                companyLimit: 25,
                employment: "recently_left",
                leftWithinMonths: 12,
              },
              intent: "Recently left a competitor",
              kind: "company_cohort",
              share: 40,
            }),
            routeProgress(2, {
              childId: "distressed",
              cohort: {
                companies: [],
                companyCount: 0,
                outcome: "refused",
                providerTotalCount: null,
                refusalCode: "capability_disabled",
              },
              cohortPlan: {
                companyLimit: 10,
                employment: "current",
                leftWithinMonths: null,
              },
              intent: "Distressed employers",
              kind: "company_cohort",
              searchState: "refused",
              share: 10,
            }),
          ]),
          status: "loaded" as const,
        }),
      }),
    );

    const rows = within(
      screen.getByRole("table", { name: "Retrieval routes for this run" }),
    ).getAllByRole("row");
    expect(rows[2]).toHaveTextContent(
      "Company-first: up to 25 companies, people who left in the last 12 months",
    );
    expect(rows[2]).toHaveTextContent(
      "2 companies matched: Synthetic Rival and Unnamed company",
    );
    expect(rows[3]).toHaveTextContent(
      "Company-first: up to 10 companies, people who work there now",
    );
    expect(rows[3]).toHaveTextContent(
      "Company cohort refused: company-first routes are turned off.",
    );
    expect(rows[3]).toHaveTextContent("Search refused");
    expect(rows[1]).not.toHaveTextContent("Company-first");
  });

  it("labels a historical Run's single route and keeps the summary when routes are unavailable", () => {
    renderPanel(
      Object.freeze({
        ...stateWithRun(),
        routes: Object.freeze({
          routes: Object.freeze([
            routeProgress(0, {
              childId: null,
              intent: null,
              probeObservedAt: null,
              probeTotalCount: null,
              share: 100,
            }),
          ]),
          status: "loaded" as const,
        }),
      }),
    );
    expect(
      within(
        screen.getByRole("table", { name: "Retrieval routes for this run" }),
      ).getByText("Whole Strategy"),
    ).toBeVisible();

    renderPanel(
      Object.freeze({
        ...stateWithRun(),
        routes: Object.freeze({ status: "unavailable" as const }),
      }),
    );
    expect(
      screen.getByText(
        "Route progress couldn't be loaded. The run summary above is unaffected.",
      ),
    ).toBeVisible();
    expect(screen.getAllByText("Run 1")[0]).toBeVisible();
  });

  it("shows the exact server quote without posting prices or work IDs", () => {
    renderPanel(stateWithRun("partially_completed"));

    fireEvent.click(screen.getByRole("button", { name: "Retry missing" }));
    const dialog = screen.getByRole("dialog", {
      name: "Retry missing work?",
    });
    expect(
      within(dialog).getByText(
        "Additional Search ceiling: 0 milli-credits across 0 replacement calls.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByText(
        "Additional scoring ceiling: 352 milli-USD across 2 replacement calls.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByText(/Possible existing unknown spend/u),
    ).toBeVisible();

    const form = dialog.querySelector("form");
    expect(form).not.toBeNull();
    const names = Array.from(form!.elements)
      .filter((element): element is HTMLInputElement =>
        element.hasAttribute("name"),
      )
      .map((element) => element.name)
      .sort();
    expect(names).toEqual([
      "confirmed",
      "expectedCompletionRevision",
      "expectedGeneration",
      "expectedProgressChecksum",
      "expectedQuoteChecksum",
      "idempotencyKey",
      "reason",
      "roleId",
      "sourcingRunId",
    ]);
    expect(form!.querySelector('[name*="price" i]')).toBeNull();
    expect(form!.querySelector('[name*="work" i]')).toBeNull();
  });

  it.each([
    {
      action: mocks.activate,
      confirmName: "Activate Role",
      dialogName: "Activate Role for sourcing",
      initialState: state({ executionAvailable: false, roleActive: false }),
      kind: "activation",
      openName: "Review activation",
      reason: false,
      result: {
        kind: "activation",
        outcome: "activated",
        roleLockVersion: 4,
        status: "success",
      },
    },
    {
      action: mocks.request,
      confirmName: "Request run",
      dialogName: "Request this sourcing run?",
      initialState: state(),
      kind: "run request",
      openName: "Review run request",
      reason: false,
      result: {
        kind: "run",
        outcome: "created",
        runId: "00000000-0000-4000-8000-000000000010",
        runNumber: 1,
        status: "success",
      },
    },
    {
      action: mocks.retryMissing,
      confirmName: "Authorize retry",
      dialogName: "Retry missing work?",
      initialState: stateWithRun("partially_completed"),
      kind: "missing-work retry",
      openName: "Retry missing",
      reason: true,
      result: {
        kind: "retry_missing",
        outcome: "retried",
        runId: "00000000-0000-4000-8000-000000000010",
        status: "success",
      },
    },
    {
      action: mocks.closeRun,
      confirmName: "Close with failures",
      dialogName: "Close this run with failures?",
      initialState: stateWithRun("partially_completed"),
      kind: "close with failures",
      openName: "Close with failures",
      reason: true,
      result: {
        kind: "close_with_failures",
        outcome: "closed",
        runId: "00000000-0000-4000-8000-000000000010",
        status: "success",
      },
    },
    {
      action: mocks.cancelRun,
      confirmName: "Cancel run",
      dialogName: "Cancel this run?",
      initialState: stateWithRun("partially_completed"),
      kind: "cancellation",
      openName: "Cancel run",
      reason: true,
      result: {
        kind: "cancel",
        outcome: "cancelled",
        runId: "00000000-0000-4000-8000-000000000010",
        status: "success",
      },
    },
  ])(
    "commits a successful $kind from its revalidating response without a second route refresh",
    async ({
      action,
      confirmName,
      dialogName,
      initialState,
      openName,
      reason,
      result,
    }) => {
      action.mockResolvedValue(result);
      renderPanel(initialState);

      fireEvent.click(screen.getByRole("button", { name: openName }));
      const dialog = screen.getByRole("dialog", { name: dialogName });
      if (reason) {
        fireEvent.change(within(dialog).getByLabelText("Reason"), {
          target: { value: "Synthetic lifecycle reason" },
        });
      }
      fireEvent.click(
        within(dialog).getByRole("button", { name: confirmName }),
      );

      await waitFor(() => expect(action).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: dialogName }),
        ).not.toBeInTheDocument(),
      );
      expect(mocks.refresh).not.toHaveBeenCalled();
    },
  );

  it("pauses polling behind dialogs and preserves Retry idempotency after ambiguity", async () => {
    vi.useFakeTimers();
    mocks.retryMissing.mockResolvedValue({
      code: "unavailable",
      correlationId: "00000000-0000-4000-8000-000000000014",
      kind: "retry_missing",
      status: "error",
    });
    renderPanel(stateWithRun("partially_completed"));

    fireEvent.click(screen.getByRole("button", { name: "Retry missing" }));
    const dialog = screen.getByRole("dialog", {
      name: "Retry missing work?",
    });
    act(() => vi.advanceTimersByTime(5_000));
    expect(mocks.refresh).not.toHaveBeenCalled();
    vi.useRealTimers();

    const key = (
      dialog.querySelector('input[name="idempotencyKey"]') as HTMLInputElement
    ).value;
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Retry after an ambiguous scoring response" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Authorize retry" }),
    );
    await waitFor(() => expect(mocks.retryMissing).toHaveBeenCalledOnce());
    expect(
      screen.getByRole("dialog", { name: "Retry missing work?" }),
    ).toBeVisible();
    expect(
      (
        screen
          .getByRole("dialog", { name: "Retry missing work?" })
          .querySelector('input[name="idempotencyKey"]') as HTMLInputElement
      ).value,
    ).toBe(key);
  });
});
