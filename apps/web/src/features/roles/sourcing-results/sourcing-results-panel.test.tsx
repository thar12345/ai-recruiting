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
  refresh: vi.fn(),
}));

vi.mock("@/features/roles/sourcing-results/sourcing-results-actions", () => ({
  confirmRecentContactOverrideAction: mocks.confirm,
}));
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
    ...overrides,
  };
}

function state(result = recentResult()): SourcingResultsPanelState {
  return {
    companyName: "Acme",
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

  it("moves focus to the persistent heading when refresh removes a confirmed override", async () => {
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

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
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
                hasLimitedEvidence: false,
                manualReviewRequired: false,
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
