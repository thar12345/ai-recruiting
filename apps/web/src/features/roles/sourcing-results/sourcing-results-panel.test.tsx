import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import {
  SourcingResultsPanel,
  SourcingSelectionNotFound,
} from "./sourcing-results-panel";
import type {
  SourcingResultsPanelState,
  SourcingSurfaceResultView,
} from "./sourcing-results-state";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  enrich: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/features/roles/sourcing-results/sourcing-results-actions", () => ({
  confirmRecentContactOverrideAction: mocks.confirm,
}));
vi.mock(
  "@/features/roles/sourcing-results/sourcing-enrichment-actions",
  () => ({ requestCandidateEnrichmentAction: mocks.enrich }),
);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

const ids = {
  company: "00000000-0000-4000-8000-000000000001",
  contactSafety: "00000000-0000-4000-8000-000000000002",
  idempotency: "00000000-0000-4000-8000-000000000003",
  message: "00000000-0000-4000-8000-000000000004",
  otherRole: "00000000-0000-4000-8000-000000000005",
  person: "00000000-0000-4000-8000-000000000006",
  result: "00000000-0000-4000-8000-000000000007",
  role: "00000000-0000-4000-8000-000000000008",
  run: "00000000-0000-4000-8000-000000000009",
} as const;

const unavailableFact = (fieldId: string) => ({
  availability: "absent" as const,
  fieldId,
  value: null,
});

const emptyProfile = {
  collections: {
    currentEmploymentTruncated: false,
    educationTruncated: false,
    pastEmploymentTruncated: false,
  },
  currentEmployment: [],
  education: [],
  pastEmployment: [],
  photoState: "unavailable" as const,
  profileSummary: unavailableFact("basic_profile.profile_summary"),
};

function recentResult(
  overrides: Partial<SourcingSurfaceResultView> = {},
): SourcingSurfaceResultView {
  return {
    candidacyId: null,
    companyId: ids.company,
    currentCompany: "Acme",
    currentReviewability: "not_reviewable",
    currentSuppressed: false,
    currentTitle: "VP Sales",
    displayName: "Alex Rivera",
    enrichment: null,
    evaluation: { outcome: "not_applicable" },
    exclusionReason: "recent_contact_other_role",
    headline: "Revenue leader",
    immutableEligibility: "recent_contact",
    location: "Austin, Texas",
    override: {
      contactSafetyCheckId: ids.contactSafety,
      expectedStateToken: "a".repeat(64),
      recentMessageId: ids.message,
    },
    personId: ids.person,
    profile: emptyProfile,
    providerRank: 1,
    quadrant: "unscored",
    retrievalFit: null,
    recentContact: {
      channel: "email",
      checkedAt: "2026-09-08T16:00:00.000Z",
      contactSafetyCheckId: ids.contactSafety,
      messageId: ids.message,
      otherRoleId: ids.otherRole,
      sentAt: "2026-09-01T12:00:00.000Z",
      windowDays: 90,
    },
    resultId: ids.result,
    roleId: ids.role,
    runId: ids.run,
    reviewDisposition: "not_reviewable",
    signals: null,
    ...overrides,
  };
}

const metSignals = {
  flags: {
    between_jobs: "met",
    big_company_fully_vested: "unknown",
    employer_acquired: "unknown",
    employer_headcount_decline_6m: "unknown",
    employer_layoff_event: "unknown",
    employer_next_round_trigger: "unknown",
    employer_status_deleted: "unknown",
    founder_of_shutdown_company: "not_met",
    fully_vested: "not_met",
    management_drift: "not_met",
    open_to_work_retrieved: "unknown",
    post_cliff_window: "not_met",
    pre_cliff: "not_met",
    profile_updated_within_30d: "unknown",
    recently_left: "met",
    recently_started: "not_met",
    stale_funding: "unknown",
    title_stagnation: "not_met",
  },
  inputs: {
    companyEvents: "unavailable",
    employerFacts: "not_requested",
    retrievalFlags: "not_requested",
    schemaVersion: 1,
  },
  measures: { company_tenure_months: null, current_role_tenure_months: null },
  policyId: "candidate-signals-2026-09-11-v1",
  receptivityScore: 65,
  signalCoverageBp: 5556,
} as const;

function scoredResult(
  overrides: Partial<SourcingSurfaceResultView> = {},
): SourcingSurfaceResultView {
  return recentResult({
    candidacyId: "00000000-0000-4000-8000-000000000011",
    currentReviewability: "reviewable",
    evaluation: {
      allPositiveEvidenceUnknown: false,
      candidateEvaluationId: ids.idempotency,
      createdAt: "2026-09-08T17:00:00.000Z",
      criteria: [
        {
          criterionId: "relevant_experience",
          description: "Relevant leadership experience",
          effect: "positive",
          evidence: [],
          explanation: "The persisted profile supports the criterion.",
          fulfillment: "1",
          label: "Relevant experience",
          magnitude: 2,
          outcome: "matched",
          scoreContribution: "20",
          severity: "0",
        },
      ],
      evidenceCoverage: "0.4000",
      evidenceStage: 1,
      hasLimitedEvidence: false,
      manualReviewRequired: false,
      needsEnrichedEvidence: true,
      outcome: "available",
      rankingReason: "Strong relevant experience.",
      rankingReasonEvidence: [],
      score: "90",
      scoringPolicyVersion: 2,
      thresholdsVersion: 1,
      tier: 2,
    },
    exclusionReason: null,
    immutableEligibility: "eligible",
    override: null,
    quadrant: "strong_fit_likely_to_move",
    recentContact: null,
    reviewDisposition: "pending",
    signals: metSignals,
    ...overrides,
  });
}

function state(result = recentResult()): SourcingResultsPanelState {
  return {
    companyName: "Acme",
    hardExclusions: {
      enforcement: "retrieval_filters",
      exclusions: [
        {
          description: "Only manages people rather than building.",
          id: "management_only_exclusion",
          label: "Management only",
        },
      ],
      manualConfirmationRequired: false,
      status: "loaded",
    },
    identityConflicts: [],
    page: { number: 1, totalPages: 1, totalRows: 1 },
    progress: null,
    results: [result],
    roleId: ids.role,
    roleTitle: "VP Sales",
    run: {
      companyBrainVersionId: null,
      completedAt: "2026-09-08T17:00:00.000Z",
      completionRevision: 1,
      createdAt: "2026-09-08T16:00:00.000Z",
      failureCode: null,
      id: ids.run,
      isLatest: true,
      number: 2,
      provenance: {
        companyBrainCurrent: true,
        roleBrainCurrent: true,
        strategyCurrent: true,
      },
      requestedBatchSize: 100,
      roleBrainVersionId: ids.role,
      source: "crust_search",
      startedAt: "2026-09-08T16:01:00.000Z",
      status: "completed",
      strategyVersionId: ids.run,
    },
    sort: "fit",
    summary: null,
  };
}

function renderPanel(result = recentResult()) {
  return renderWithIntl(
    <SourcingResultsPanel
      idempotencyKeys={{ [ids.result]: ids.idempotency }}
      state={state(result)}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.confirm.mockResolvedValue({ status: "idle" });
});

describe("SourcingResultsPanel hard exclusions", () => {
  const importState = (
    hardExclusions: SourcingResultsPanelState["hardExclusions"],
  ): SourcingResultsPanelState => {
    const base = state(scoredResult());
    return {
      ...base,
      hardExclusions,
      run: { ...base.run!, source: "candidate_csv" },
    };
  };
  const title = "Check imported candidates against hard exclusions";
  const unavailableTitle = "Hard exclusions couldn't be loaded";

  it("asks for manual confirmation of each hard exclusion an import did not check", () => {
    renderWithIntl(
      <SourcingResultsPanel
        idempotencyKeys={{}}
        state={importState({
          enforcement: "not_checked",
          exclusions: [
            {
              description: "Only manages people rather than building.",
              id: "management_only_exclusion",
              label: "Management only",
            },
          ],
          manualConfirmationRequired: true,
          status: "loaded",
        })}
      />,
    );
    const alert = screen.getByText(title).closest('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(
      within(alert as HTMLElement).getByText(
        "Management only: Only manages people rather than building.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(unavailableTitle)).toBeNull();
  });

  it("says so when an import Run's hard exclusions could not be read", () => {
    renderWithIntl(
      <SourcingResultsPanel
        idempotencyKeys={{}}
        state={importState({ status: "unavailable" })}
      />,
    );
    expect(screen.getByText(unavailableTitle)).toBeVisible();
    expect(screen.queryByText(title)).toBeNull();
  });

  it("adds no notice when Crust Search retrieval enforced the hard exclusions", () => {
    renderWithIntl(
      <SourcingResultsPanel
        idempotencyKeys={{}}
        state={{
          ...state(scoredResult()),
          hardExclusions: { status: "unavailable" },
        }}
      />,
    );
    expect(screen.queryByText(title)).toBeNull();
    expect(screen.queryByText(unavailableTitle)).toBeNull();
  });
});

describe("SourcingResultsPanel", () => {
  it("renders result navigation as links without button-semantics errors", () => {
    const consoleError = vi.spyOn(console, "error");
    try {
      renderWithIntl(
        <>
          <SourcingResultsPanel
            idempotencyKeys={{}}
            state={{
              ...state(),
              page: { number: 2, totalPages: 3, totalRows: 101 },
            }}
          />
          <SourcingSelectionNotFound roleId={ids.role} />
        </>,
      );

      for (const [name, href] of [
        ["Review this batch", `/roles/${ids.role}/review?runId=${ids.run}`],
        [
          "Previous 50",
          `/roles/${ids.role}/sourcing?runId=${ids.run}&resultsPage=1`,
        ],
        [
          "Next 50",
          `/roles/${ids.role}/sourcing?runId=${ids.run}&resultsPage=3`,
        ],
        ["View latest run", `/roles/${ids.role}/sourcing`],
      ] as const) {
        expect(screen.getByRole("link", { name })).toHaveAttribute(
          "href",
          href,
        );
      }
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("keeps the selected sort on pagination and marks the active sort link", () => {
    renderWithIntl(
      <SourcingResultsPanel
        idempotencyKeys={{}}
        state={{
          ...state(scoredResult()),
          page: { number: 2, totalPages: 3, totalRows: 101 },
          sort: "receptivity",
        }}
      />,
    );
    expect(screen.getByRole("link", { name: "Next 50" })).toHaveAttribute(
      "href",
      `/roles/${ids.role}/sourcing?runId=${ids.run}&resultsPage=3&resultsSort=receptivity`,
    );
    const sortNav = screen.getByRole("navigation", {
      name: "Sort sourcing results",
    });
    expect(
      within(sortNav).getByRole("link", { name: "Receptivity" }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      within(sortNav).getByRole("link", { name: "Quadrant" }),
    ).toHaveAttribute(
      "href",
      `/roles/${ids.role}/sourcing?runId=${ids.run}&resultsPage=1&resultsSort=quadrant`,
    );
    expect(
      within(sortNav).getByRole("link", { name: "Fit" }),
    ).not.toHaveAttribute("aria-current");
    expect(
      screen.getByRole("heading", { name: "Ordered by receptivity (1)" }),
    ).toBeVisible();
  });

  it("groups quadrant order by section and shows receptivity evidence", () => {
    const { container } = renderWithIntl(
      <SourcingResultsPanel
        idempotencyKeys={{}}
        state={{
          ...state(scoredResult()),
          results: [
            scoredResult(),
            scoredResult({
              displayName: "Pending Signals Person",
              quadrant: "unscored",
              resultId: "00000000-0000-4000-8000-000000000013",
              signals: null,
            }),
          ],
          sort: "quadrant",
        }}
      />,
    );
    const sections = [
      ...container.querySelectorAll(
        '[data-slot="sourcing-results-quadrant-section"] > h3',
      ),
    ].map((heading) => heading.textContent);
    expect(sections).toEqual([
      "Strong fit, likely to move (1)",
      "Not yet ranked (1)",
    ]);
    expect(screen.getByText("Between jobs")).toBeVisible();
    expect(screen.getAllByText("+35")[0]).toBeVisible();
    expect(screen.getByText("Receptivity 65 of 100")).toBeVisible();
    expect(screen.getAllByText("Needs enriched evidence")[0]).toBeVisible();
    expect(
      screen.getByText(
        "Receptivity signals have not been computed for this result yet.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Show ordinary Tier 3/u)).not.toBeInTheDocument();
  });

  it("offers a server-priced enrichment request and explains its allowance", async () => {
    const quote = {
      generation: 1 as const,
      priceMilliCredits: 3_000,
      scoringReservationMilliUsd: 176,
    };
    renderWithIntl(
      <SourcingResultsPanel
        idempotencyKeys={{ [ids.result]: ids.idempotency }}
        state={state(
          scoredResult({
            enrichment: {
              devPlatformState: null,
              enrichedProfile: null,
              generation: null,
              request: quote,
              requestReason: "available",
              source: null,
              stage2FailureSubCode: null,
              stage2Status: "not_registered",
              state: "not_requested",
            },
          }),
        )}
      />,
    );
    expect(screen.getByText("Scored on Search evidence")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Enrich this candidate" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Enrich Alex Rivera?",
    });
    expect(within(dialog).getByText("Up to 3 Crustdata credits")).toBeVisible();
    expect(
      within(dialog).getByText("Up to 176 milli-USD scoring reservation"),
    ).toBeVisible();
    expect(
      within(dialog).queryByText(/one replacement Provena allows/u),
    ).not.toBeInTheDocument();
    const hidden = (name: string) =>
      dialog.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value;
    expect(hidden("expectedPriceMilliCredits")).toBe("3000");
    expect(hidden("expectedScoringReservationMilliUsd")).toBe("176");
    expect(hidden("idempotencyKey")).toBe(ids.idempotency);
    expect(hidden("resultId")).toBe(ids.result);
  });

  it("commits a successful enrichment request from its revalidating response without a second route refresh", async () => {
    mocks.enrich.mockResolvedValue({
      generation: 1,
      outcome: "requested",
      resultId: ids.result,
      status: "success",
    });
    renderWithIntl(
      <SourcingResultsPanel
        idempotencyKeys={{ [ids.result]: ids.idempotency }}
        state={state(
          scoredResult({
            enrichment: {
              devPlatformState: null,
              enrichedProfile: null,
              generation: null,
              request: {
                generation: 1,
                priceMilliCredits: 3_000,
                scoringReservationMilliUsd: 176,
              },
              requestReason: "available",
              source: null,
              stage2FailureSubCode: null,
              stage2Status: "not_registered",
              state: "not_requested",
            },
          }),
        )}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Enrich this candidate" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Enrich Alex Rivera?",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Enrich and rescore" }),
    );

    await waitFor(() => expect(mocks.enrich).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("labels a replacement request and withholds enrichment from suppressed results", () => {
    const replacement = {
      devPlatformState: null,
      enrichedProfile: null,
      generation: 1 as const,
      request: {
        generation: 2 as const,
        priceMilliCredits: 1_000,
        scoringReservationMilliUsd: 176,
      },
      requestReason: "available" as const,
      source: "automatic" as const,
      stage2FailureSubCode: null,
      stage2Status: "not_registered" as const,
      state: "unknown" as const,
    };
    const { rerender } = renderWithIntl(
      <SourcingResultsPanel
        idempotencyKeys={{ [ids.result]: ids.idempotency }}
        state={state(scoredResult({ enrichment: replacement }))}
      />,
    );
    expect(screen.getByText("Enrichment outcome unknown")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry enrichment" }));
    expect(
      screen.getByText(/one replacement Provena allows for this result/u),
    ).toBeVisible();
    rerender(
      <SourcingResultsPanel
        idempotencyKeys={{ [ids.result]: ids.idempotency }}
        state={state(
          scoredResult({
            currentReviewability: "suppressed",
            currentSuppressed: true,
            enrichment: replacement,
          }),
        )}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Retry enrichment" }),
    ).not.toBeInTheDocument();
  });

  it("labels a ranked route's Search fit as retrieval context, apart from the score", () => {
    const { container, unmount } = renderPanel(
      scoredResult({ retrievalFit: "possible" }),
    );
    const badge = container.querySelector(
      '[data-slot="sourcing-result-retrieval-fit"]',
    );
    expect(badge).toHaveTextContent("Search fit: possible");
    expect(badge).toHaveAttribute(
      "title",
      "How the ranked Search ranked this profile for its query. It is not evidence about the person and never decides a criterion.",
    );
    unmount();

    const unranked = renderPanel(scoredResult());
    expect(
      unranked.container.querySelector(
        '[data-slot="sourcing-result-retrieval-fit"]',
      ),
    ).toBeNull();
    expect(screen.queryByText(/Search fit/u)).not.toBeInTheDocument();
  });

  it("explains a result whose evidence was too large to send for scoring", () => {
    const failed = renderPanel(
      scoredResult({
        evaluation: {
          failureCode: "input_too_large",
          outcome: "failed",
          workGeneration: 1,
          workItemId: ids.idempotency,
          workStatus: "failed",
        },
      }),
    );
    expect(screen.getByText("Scoring unavailable")).toBeVisible();
    expect(screen.getByText("Generation 1 · Failed")).toBeVisible();
    expect(
      screen.getByText(
        "This profile holds more evidence than one scoring request can carry, even after its oldest records were left out, so it was not sent for scoring.",
      ),
    ).toBeVisible();
    failed.unmount();

    renderPanel(
      scoredResult({
        evaluation: {
          failureCode: "configuration_unavailable",
          outcome: "failed",
          workGeneration: 1,
          workItemId: ids.idempotency,
          workStatus: "failed",
        },
      }),
    );
    expect(screen.getByText("Scoring unavailable")).toBeVisible();
    expect(
      screen.queryByText(/more evidence than one scoring request/u),
    ).not.toBeInTheDocument();
  });

  it("renders the whole-Run summary with an unavailable pool size", () => {
    renderWithIntl(
      <SourcingResultsPanel
        idempotencyKeys={{}}
        state={{
          ...state(scoredResult()),
          summary: {
            candidateCount: 2,
            enrichedProfileCount: 0,
            stage2ScoredCount: 0,
            evaluatedCount: 1,
            stage1MedianEvidenceCoverage: "0.4000",
            stage2MedianEvidenceCoverage: null,
            medianSignalCoverageBp: 5556,
            needsEnrichedEvidenceCount: 1,
            aggregatePoolSize: null,
            routePools: [],
            quadrantCounts: {
              strong_fit_less_likely: 0,
              strong_fit_likely_to_move: 1,
              unscored: 1,
              weaker_fit_less_likely: 0,
              weaker_fit_likely_to_move: 0,
            },
            signalsComputedCount: 1,
          },
        }}
      />,
    );
    const summary = screen.getByRole("region", {
      name: "Run quality summary",
    });
    expect(within(summary).getByText("Unavailable")).toBeVisible();
    expect(within(summary).getByText("40%")).toBeVisible();
    expect(within(summary).getByText("1 of 1 scored candidates")).toBeVisible();
    expect(within(summary).getByText("1 of 2 candidates")).toBeVisible();
  });

  it("shows readable exact contact evidence and submits only its bound DTO", async () => {
    renderPanel();

    expect(screen.getByText("Alex Rivera")).toBeVisible();
    expect(screen.getByText("Email", { exact: true })).toBeVisible();
    expect(
      screen.getByText("Another Role at this Company", { exact: true }),
    ).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", { name: "Review recent-contact override" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Override recent contact for Alex Rivera?",
    });
    const confirm = within(dialog).getByRole("button", {
      name: "Override and surface",
    });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Reason for overriding"), {
      target: { value: " Client explicitly cleared this shared contact. " },
    });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce());
    const submitted = mocks.confirm.mock.calls[0]?.[1] as FormData;
    expect(
      [...submitted.keys()].filter((key) => !key.startsWith("$ACTION_")).sort(),
    ).toEqual(
      [
        "companyId",
        "contactSafetyCheckId",
        "expectedStateToken",
        "idempotencyKey",
        "personId",
        "reason",
        "recentMessageId",
        "resultId",
        "roleId",
        "runId",
      ].sort(),
    );
    expect(submitted.get("contactSafetyCheckId")).toBe(ids.contactSafety);
    expect(submitted.get("expectedStateToken")).toBe("a".repeat(64));
    expect(submitted.get("recentMessageId")).toBe(ids.message);
    expect(submitted.get("idempotencyKey")).toBe(ids.idempotency);
  });

  it("cancels without submitting and restores focus to its launcher", async () => {
    renderPanel();
    const launcher = screen.getByRole("button", {
      name: "Review recent-contact override",
    });
    launcher.focus();
    fireEvent.click(launcher);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(launcher).toHaveFocus());
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("moves focus to the persistent heading when the revalidated page removes a confirmed override", async () => {
    mocks.confirm.mockResolvedValue({
      outcome: "confirmed",
      resultId: ids.result,
      status: "success",
    });
    const rendered = renderPanel();
    const launcher = screen.getByRole("button", {
      name: "Review recent-contact override",
    });
    launcher.focus();
    fireEvent.click(launcher);
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason for overriding"), {
      target: { value: "Client confirmed this person may be reviewed" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Override and surface" }),
    );

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The action revalidates the Sourcing route; its response carries the
    // refreshed page, so the dialog must not ask for a second render.
    expect(mocks.refresh).not.toHaveBeenCalled();
    rendered.rerender(
      <SourcingResultsPanel
        idempotencyKeys={{}}
        state={{
          ...state(),
          results: [
            recentResult({
              candidacyId: "00000000-0000-4000-8000-000000000011",
              currentReviewability: "reviewable",
              evaluation: {
                allPositiveEvidenceUnknown: false,
                candidateEvaluationId: ids.idempotency,
                createdAt: "2026-09-08T17:00:00.000Z",
                criteria: [
                  {
                    criterionId: "relevant_experience",
                    description: "Relevant leadership experience",
                    effect: "positive",
                    evidence: [],
                    explanation:
                      "The persisted profile supports the criterion.",
                    fulfillment: "1",
                    label: "Relevant experience",
                    magnitude: 2,
                    outcome: "matched",
                    scoreContribution: "20",
                    severity: "0",
                  },
                ],
                evidenceCoverage: "1",
                evidenceStage: 1,
                hasLimitedEvidence: false,
                manualReviewRequired: false,
                needsEnrichedEvidence: null,
                outcome: "available",
                rankingReason: "Strong relevant experience.",
                rankingReasonEvidence: [],
                score: "90",
                scoringPolicyVersion: 1,
                thresholdsVersion: 1,
                tier: 1,
              },
              exclusionReason: null,
              immutableEligibility: "eligible",
              override: null,
              reviewDisposition: "pending",
            }),
          ],
          run: { ...state().run!, status: "evaluating" },
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", {
          name: "Review recent-contact override",
        }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: "Live sourcing results" }),
      ).toHaveFocus();
    });
  });

  it("renders identity conflicts as inspectable non-reviewable exclusions", () => {
    renderWithIntl(
      <SourcingResultsPanel
        idempotencyKeys={{}}
        state={{
          ...state(),
          identityConflicts: [
            {
              displayName: "Conflicting Synthetic Profile",
              id: "00000000-0000-4000-8000-000000000012",
              providerOrdinal: 7,
            },
          ],
          results: [],
          run: { ...state().run!, status: "evaluating" },
        }}
      />,
    );

    expect(screen.getByText("Conflicting Synthetic Profile")).toBeVisible();
    expect(screen.getByText("Provider result position 8")).toBeVisible();
    expect(screen.getByText("Not reviewable")).toBeVisible();
    expect(
      screen.getByText(/canonical LinkedIn and provider identities conflict/u),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Review recent-contact override" }),
    ).not.toBeInTheDocument();
  });

  it("keeps immutable evidence visible but removes override after suppression", () => {
    renderPanel(
      recentResult({
        currentReviewability: "suppressed",
        currentSuppressed: true,
        override: null,
      }),
    );

    expect(screen.getByText("Suppressed now", { exact: true })).toBeVisible();
    expect(
      screen.getByText("This Person is now suppressed", { exact: true }),
    ).toBeVisible();
    expect(screen.getByText("Email", { exact: true })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Review recent-contact override" }),
    ).not.toBeInTheDocument();
  });

  it("announces and focuses a refused confirmation", async () => {
    mocks.confirm.mockResolvedValue({
      code: "suppressed",
      correlationId: "00000000-0000-4000-8000-000000000010",
      status: "error",
    });
    renderPanel();
    fireEvent.click(
      screen.getByRole("button", { name: "Review recent-contact override" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason for overriding"), {
      target: { value: "Client confirmed this person may be reviewed" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Override and surface" }),
    );

    const alert = await within(dialog).findByRole("alert");
    await waitFor(() => expect(alert).toHaveFocus());
    expect(alert).toHaveTextContent("Suppression cannot be overridden");
    expect(screen.getByRole("dialog")).toBeVisible();
  });
});
