import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { vi } from "vitest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  CandidateReviewDetail,
  CandidateReviewQueue,
} from "@provena/application";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  approveReviewedCandidateAction,
  skipReviewedCandidateAction,
  type CandidateApprovalActionState,
} from "@/features/roles/candidate-review-actions";
import { rejectCandidateFromResultsAction } from "@/features/roles/candidate-decision-actions";
import { ReviewScreen } from "./review-screen";
vi.mock("@/features/roles/candidate-review-actions", () => ({
  approveReviewedCandidateAction: vi.fn(),
  rejectReviewedCandidateAction: vi.fn(),
  skipReviewedCandidateAction: vi.fn(),
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: vi.fn(),
  rejectCandidateFromResultsAction: vi.fn(),
}));
const approveAction = vi.mocked(approveReviewedCandidateAction);
const rejectAction = vi.mocked(rejectCandidateFromResultsAction);
const skipAction = vi.mocked(skipReviewedCandidateAction);

const queue: CandidateReviewQueue = {
  runId: "11111111-1111-4111-8111-111111111111",
  runNumber: 2,
  runStatus: "completed",
  strategyVersionId: "22222222-2222-4222-8222-222222222222",
  storedCount: 60,
  pendingCount: 55,
  approvedCount: 2,
  rejectedCount: 1,
  skippedCount: 1,
  unavailableCount: 1,
  readyCount: 2,
  pass: "pending",
  afterResultId: null,
  recoveryAfterResultId: null,
  selectedResultId: "33333333-3333-4333-8333-333333333333",
  selectedReviewable: true,
  selectedPosition: 1,
  previousResultId: null,
  nextResultId: "44444444-4444-4444-8444-444444444444",
};
const detail: CandidateReviewDetail = {
  resultId: queue.selectedResultId!,
  runId: queue.runId,
  runNumber: 2,
  strategyVersionId: queue.strategyVersionId,
  strategyVersionNumber: 3,
  profileSnapshotId: "55555555-5555-4555-8555-555555555555",
  candidacyId: "66666666-6666-4666-8666-666666666666",
  pipelineState: "surfaced",
  candidacyLockVersion: "0",
  reviewDisposition: "pending",
  approvalAvailability: { available: true, reason: null },
  rejectionReasons: {
    standardCatalogVersion: 1,
    standards: [
      "too_senior",
      "too_junior",
      "wrong_industry",
      "tenure_too_long",
      "already_done_exact_role",
    ],
    brainVersionId: null,
    brain: [],
  },
  decision: null,
  latestSkip: null,
  profileSchemaVersion: 2,
  observedAt: new Date("2026-09-21T00:00:00Z"),
  matchScore: 70,
  profile: {
    fullName: "Synthetic Candidate",
    headline: "Stored headline",
    location: null,
    currentTitle: "Engineer",
    currentCompanyName: "Synthetic Company",
    photoUrl: null,
    linkedinUrl: "https://www.linkedin.com/in/synthetic-candidate",
    currentEmployment: [],
    pastEmployment: [],
    schools: [],
    richerDetailsSaved: false,
    collectionEvidence: {
      currentEmployment: {
        invalidWithinLimitCount: null,
        omittedByLimitCount: null,
        receivedCount: null,
      },
      pastEmployment: {
        invalidWithinLimitCount: null,
        omittedByLimitCount: null,
        receivedCount: null,
      },
      schools: {
        invalidWithinLimitCount: null,
        omittedByLimitCount: null,
        receivedCount: null,
      },
    },
  },
  signalScores: {
    schemaVersion: 1,
    judgementPending: 1,
    criteria: [
      {
        key: "opaque-criterion-key",
        signal: "title_match",
        status: "scored",
        fulfilment: 0.5,
        weight: "high",
      },
    ],
    facts: {
      tenure: { averageMonths: 24, currentMonths: null, employers: 2 },
      trajectory: { label: "unknown", promotions: 0, spanMonths: null },
    },
  },
  evaluation: null,
};

describe("saved candidate profile review", () => {
  it("renders score evidence without a fabricated tier and keeps run-pinned navigation accessible", () => {
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: { outcome: "loaded", queue },
          detail: { outcome: "loaded", detail },
        }}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Synthetic Candidate" }),
    ).toHaveFocus();
    expect(screen.getByRole("button", { name: /^Previous$/u })).toBeDisabled();
    expect(screen.getByRole("link", { name: /^Next$/u })).toHaveAttribute(
      "href",
      `/roles/role/review?run=${queue.runId}&pass=pending&candidate=${queue.nextResultId}`,
    );
    expect(screen.getByRole("link", { name: "Exit Run 2" })).toHaveAttribute(
      "href",
      `/roles/role/sourcing?run=${queue.runId}`,
    );
    expect(
      screen.getByRole("link", { name: "Outreach · 2 Ready from this run" }),
    ).toHaveAttribute("href", "/roles/role/outreach");
    expect(screen.queryByText(/Tier/u)).not.toBeInTheDocument();
    expect(screen.getByText("Title matches")).toBeVisible();
    expect(screen.getByText("50% fulfilment · High weight")).toBeVisible();
    expect(screen.queryByText("opaque-criterion-key")).not.toBeInTheDocument();
    expect(screen.getByText("Engineer")).toBeVisible();
    expect(screen.getByText("Synthetic Company")).toBeVisible();
    expect(
      screen.getByText(
        "Degree, location, and school description details were not saved in this older profile.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Approve" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Reject" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Skip for now" })).toBeVisible();
  });

  it("keeps the Role-wide Outreach handoff available when this run has no Ready candidates", () => {
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: { outcome: "loaded", queue: { ...queue, readyCount: 0 } },
          detail: { outcome: "loaded", detail },
        }}
      />,
    );

    expect(
      screen.getByRole("link", { name: "Outreach · 0 Ready from this run" }),
    ).toHaveAttribute("href", "/roles/role/outreach");
  });

  it("renders v3 education source text and truthful loss notices without interpreting markup", () => {
    const sourceDescription =
      "Research lab\n<a href='https://bad.test'>Society</a>";
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: { outcome: "loaded", queue },
          detail: {
            outcome: "loaded",
            detail: {
              ...detail,
              profileSchemaVersion: 3,
              profile: {
                ...detail.profile,
                richerDetailsSaved: true,
                currentEmployment: Array.from({ length: 10 }, (_, index) => ({
                  employerName: `Current ${index + 1}`,
                  title: "Engineer",
                  startDate: null,
                  endDate: null,
                })),
                schools: [
                  {
                    degree: "Master of Science",
                    degreeTruncated: false,
                    description: sourceDescription,
                    descriptionTruncated: true,
                    endDate: null,
                    location: "Cambridge, Massachusetts",
                    locationTruncated: false,
                    name: "Example Institute",
                    startDate: null,
                  },
                ],
                collectionEvidence: {
                  currentEmployment: {
                    invalidWithinLimitCount: 0,
                    omittedByLimitCount: 2,
                    receivedCount: 12,
                  },
                  pastEmployment: {
                    invalidWithinLimitCount: 0,
                    omittedByLimitCount: 0,
                    receivedCount: 0,
                  },
                  schools: {
                    invalidWithinLimitCount: 1,
                    omittedByLimitCount: 0,
                    receivedCount: 2,
                  },
                },
              },
            },
          },
        }}
      />,
    );

    expect(screen.getByText("Degree: Master of Science")).toBeVisible();
    expect(
      screen.getByText("Location: Cambridge, Massachusetts"),
    ).toBeVisible();
    expect(
      screen.getByText(
        (_content, element) => element?.textContent === sourceDescription,
        { selector: "p" },
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Society" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Saved source text was shortened by Provena."),
    ).toBeVisible();
    expect(
      screen.getByText(
        "2 additional returned entries were omitted by the saved-profile limit.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "1 returned entry was incomplete or unreadable and could not be saved.",
      ),
    ).toBeVisible();
  });

  it("retains whole-run counts and navigation after a detail failure", () => {
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: { outcome: "loaded", queue },
          detail: { outcome: "unavailable" },
        }}
      />,
    );
    const counts = screen.getByLabelText("Whole-run review counts");
    expect(counts).toHaveAttribute("aria-live", "polite");
    expect(counts).toHaveAttribute("aria-atomic", "true");
    expect(within(counts).getByText("60")).toBeVisible();
    expect(within(counts).getByText("55")).toBeVisible();
    expect(screen.getByText("Profile detail is unavailable")).toBeVisible();
    expect(screen.getByRole("link", { name: /^Next$/u })).toBeVisible();
    expect(screen.getByRole("link", { name: "Exit Run 2" })).toBeVisible();
  });

  it("does not offer a next URL after the final candidate", () => {
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: {
            outcome: "loaded",
            queue: { ...queue, selectedPosition: 55, nextResultId: null },
          },
          detail: { outcome: "loaded", detail },
        }}
      />,
    );
    expect(screen.getByRole("button", { name: /^Next$/u })).toBeDisabled();
    expect(
      screen.queryByRole("link", { name: /^Next$/u }),
    ).not.toBeInTheDocument();
  });
});

describe("candidate profile photo", () => {
  const photoUrl = "https://images.example.test/synthetic-candidate.jpg";
  let preloads: { referrerPolicy: string; src: string }[];

  beforeEach(() => {
    preloads = [];
    // jsdom never loads an image, and Base UI mounts the `<img>` only once its
    // own preload reports `load`, so stand in for the preload and succeed.
    class LoadingImage {
      complete = false;
      crossOrigin: string | null = null;
      naturalWidth = 0;
      onerror: (() => void) | null = null;
      onload: (() => void) | null = null;
      referrerPolicy = "";
      sizes = "";
      srcset = "";
      set src(value: string) {
        preloads.push({ referrerPolicy: this.referrerPolicy, src: value });
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", LoadingImage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const renderCandidate = (savedPhotoUrl: string | null) =>
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: { outcome: "loaded", queue },
          detail: {
            outcome: "loaded",
            detail: {
              ...detail,
              profile: { ...detail.profile, photoUrl: savedPhotoUrl },
            },
          },
        }}
      />,
    );

  it("renders the saved provider photo without sending a referrer, decorative for assistive technology", async () => {
    const { container } = renderCandidate(photoUrl);

    await waitFor(() => {
      expect(
        container.querySelector('img[data-slot="avatar-image"]'),
      ).not.toBeNull();
    });
    const image = container.querySelector('img[data-slot="avatar-image"]');
    expect(image).toHaveAttribute("src", photoUrl);
    expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(image).toHaveAttribute("decoding", "async");
    expect(image).toHaveAttribute("alt", "");
    expect(preloads).toEqual([
      { referrerPolicy: "no-referrer", src: photoUrl },
    ]);
    expect(screen.queryByText("SC")).not.toBeInTheDocument();
  });

  it("keeps the initials when the provider saved no photo", () => {
    const { container } = renderCandidate(null);

    expect(screen.getByText("SC")).toBeVisible();
    expect(container.querySelector("img")).toBeNull();
    expect(preloads).toEqual([]);
  });
});

describe("candidate Skip controls", () => {
  beforeEach(() => {
    skipAction.mockReset();
    skipAction.mockResolvedValue({ status: "error", code: "refused" });
  });

  const review = (
    selected: CandidateReviewDetail = detail,
    currentQueue: CandidateReviewQueue = queue,
  ) => (
    <ReviewScreen
      roleId="77777777-7777-4777-8777-777777777777"
      companyName="Company"
      roleTitle="Role"
      data={{
        queue: { outcome: "loaded", queue: currentQueue },
        detail: { outcome: "loaded", detail: selected },
      }}
    />
  );

  async function clickSkip() {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    });
  }

  function submission(index: number) {
    const posted = skipAction.mock.calls[index]?.[1];
    if (posted === undefined) throw new Error("Expected a Skip request.");
    return Object.fromEntries(posted.entries());
  }

  it("retains the exact request key and evidence after a rejected browser transport promise", async () => {
    skipAction
      .mockRejectedValueOnce(new Error("synthetic transport loss"))
      .mockResolvedValueOnce({ status: "error", code: "refused" });
    renderWithIntl(review());

    await clickSkip();

    expect(
      await screen.findByText(/could not confirm whether Skip was recorded/u),
    ).toBeVisible();
    const first = submission(0);
    expect(first).toMatchObject({
      runId: detail.runId,
      resultId: detail.resultId,
      expectedLockVersion: detail.candidacyLockVersion,
      expectedReviewDisposition: "pending",
      pass: "pending",
      afterResultId: "",
    });

    await clickSkip();

    expect(submission(1)).toEqual(first);
    expect(
      await screen.findByText(
        /saved candidate or Role state no longer permits/u,
      ),
    ).toBeVisible();
  });

  it("re-Skips in a bounded skipped pass without lowering its cursor", async () => {
    renderWithIntl(
      review(
        {
          ...detail,
          reviewDisposition: "skipped",
          latestSkip: {
            id: "99999999-9999-4999-8999-999999999999",
            actorMemberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            occurredAt: new Date("2026-09-21T01:00:00Z"),
          },
        },
        {
          ...queue,
          pass: "skipped",
          pendingCount: 0,
          skippedCount: 2,
          afterResultId: "88888888-8888-4888-8888-888888888888",
          selectedPosition: 1,
          previousResultId: null,
        },
      ),
    );

    expect(
      screen.getByText(
        "This candidate was skipped earlier and remains open for a decision.",
      ),
    ).toBeVisible();
    await clickSkip();

    expect(submission(0)).toMatchObject({
      expectedReviewDisposition: "skipped",
      pass: "skipped",
      afterResultId: "88888888-8888-4888-8888-888888888888",
    });
  });
});

describe("review pass completion", () => {
  it("focuses the pending finish state and offers the finite skipped pass", () => {
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: {
            outcome: "no_pending_candidates",
            queue: {
              ...queue,
              pendingCount: 0,
              skippedCount: 2,
              readyCount: 17,
              selectedResultId: null,
              selectedReviewable: false,
              selectedPosition: null,
              nextResultId: null,
            },
          },
          detail: null,
        }}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Pending review is complete" }),
    ).toHaveFocus();
    expect(
      screen.getByRole("link", { name: "Review skipped (2)" }),
    ).toHaveAttribute(
      "href",
      `/roles/role/review?run=${queue.runId}&pass=skipped`,
    );
    expect(
      screen.getByRole("link", {
        name: "Go to Outreach · 17 Ready from this run",
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Approving puts candidates in Ready. Outreach opens the Role-wide Ready pool, where you choose who to publish; approval alone does not start enrichment or sending.",
      ),
    ).toBeVisible();
  });

  it("finishes a skipped pass without wrapping to an earlier deferred candidate", () => {
    const cursor = "99999999-9999-4999-8999-999999999999";
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: {
            outcome: "pass_exhausted",
            queue: {
              ...queue,
              pass: "skipped",
              pendingCount: 0,
              skippedCount: 2,
              afterResultId: cursor,
              recoveryAfterResultId: cursor,
              selectedResultId: null,
              selectedReviewable: false,
              selectedPosition: null,
              previousResultId: null,
              nextResultId: null,
            },
          },
          detail: null,
        }}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Skipped pass complete" }),
    ).toHaveFocus();
    expect(
      screen.getByRole("link", { name: "Review skipped (2)" }),
    ).toHaveAttribute(
      "href",
      `/roles/role/review?run=${queue.runId}&pass=skipped`,
    );
  });
});

describe("candidate approval controls", () => {
  beforeEach(() => {
    approveAction.mockReset();
    approveAction.mockResolvedValue({ status: "error", code: "unavailable" });
  });

  const review = (
    selected: CandidateReviewDetail = detail,
    currentQueue: CandidateReviewQueue = queue,
  ) => (
    <ReviewScreen
      roleId="77777777-7777-4777-8777-777777777777"
      companyName="Company"
      roleTitle="Role"
      data={{
        queue: { outcome: "loaded", queue: currentQueue },
        detail: { outcome: "loaded", detail: selected },
      }}
    />
  );

  async function clickApprove() {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    });
  }

  function submission(index: number) {
    const posted = approveAction.mock.calls[index]?.[1];
    if (posted === undefined) throw new Error("Expected an approval request.");
    return Object.fromEntries(posted.entries());
  }

  it("disables approval, Previous, Next and Exit until the save settles, then retains a conflicted card", async () => {
    let settle: (state: CandidateApprovalActionState) => void = () => {
      throw new Error("Approval was not started.");
    };
    approveAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    renderWithIntl(
      review(detail, {
        ...queue,
        previousResultId: "88888888-8888-4888-8888-888888888888",
      }),
    );
    await clickApprove();
    expect(screen.getByRole("button", { name: "Approving…" })).toBeDisabled();
    for (const name of [
      "Previous",
      "Next",
      "Exit Run 2",
      "Outreach · 2 Ready from this run",
    ]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
      expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();
    }
    expect(approveAction).toHaveBeenCalledOnce();
    await act(async () => {
      settle({ status: "error", code: "conflict" });
    });
    expect(screen.getByText("Candidate changed")).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Synthetic Candidate" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      expect.stringContaining(queue.nextResultId!),
    );
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  // S5a (PRO-303): approve/reject/skip_reviewed_candidate refuse
  // `run_superseded` once the run has a completed child in its lineage; the
  // card names that distinctly rather than the generic "unavailable" copy
  // and links back to Sourcing, where the now-superseded run no longer
  // appears on the unfinished-review list.
  it("names a superseded run distinctly and links to Sourcing", async () => {
    approveAction.mockResolvedValueOnce({
      status: "error",
      code: "superseded",
    });
    renderWithIntl(review());
    await clickApprove();
    expect(screen.getByText("This run has newer results")).toBeVisible();
    expect(
      screen.getByRole("link", {
        name: "Go to Sourcing to review the newest run.",
      }),
    ).toHaveAttribute(
      "href",
      "/roles/77777777-7777-4777-8777-777777777777/sourcing",
    );
  });

  it("retries an uncertain response with the same key and exact evidence without claiming nothing was saved", async () => {
    renderWithIntl(review());
    await clickApprove();
    expect(
      screen.getByText(
        /We could not confirm whether the approval was recorded/u,
      ),
    ).toBeVisible();
    expect(
      screen.queryByText("Approval was not recorded"),
    ).not.toBeInTheDocument();
    const first = submission(0);
    expect(first).toMatchObject({
      runId: detail.runId,
      resultId: detail.resultId,
      candidacyId: detail.candidacyId,
      profileSnapshotId: detail.profileSnapshotId,
      strategyVersionId: detail.strategyVersionId,
      expectedLockVersion: "0",
      expectedReviewDisposition: "pending",
    });
    await clickApprove();
    expect(submission(1)).toEqual(first);
  });

  it("contains a rejected browser transport promise and retries the frozen approval", async () => {
    approveAction
      .mockRejectedValueOnce(new Error("synthetic response loss"))
      .mockResolvedValueOnce({ status: "error", code: "conflict" });
    renderWithIntl(review());

    await clickApprove();

    expect(
      await screen.findByText(
        /We could not confirm whether the approval was recorded/u,
      ),
    ).toBeVisible();
    const first = submission(0);

    await clickApprove();

    expect(submission(1)).toEqual(first);
    expect(await screen.findByText("Candidate changed")).toBeVisible();
  });

  it("starts a new request identity when the exact viewed evidence changes", async () => {
    const view = renderWithIntl(review());
    await clickApprove();
    const first = submission(0);
    view.rerender(review({ ...detail, candidacyLockVersion: "1" }));
    await clickApprove();
    expect(submission(1).idempotencyKey).not.toEqual(first.idempotencyKey);
    expect(submission(1).expectedLockVersion).toBe("1");
    expect(submission(1).resultId).toBe(first.resultId);
  });

  it("releases disabled navigation if revalidation removes the pending profile", async () => {
    let settle: (state: CandidateApprovalActionState) => void = () => {
      throw new Error("Approval was not started.");
    };
    approveAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    const view = renderWithIntl(review());
    await clickApprove();
    expect(screen.getByRole("button", { name: "Exit Run 2" })).toBeDisabled();
    view.rerender(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: {
            outcome: "no_pending_candidates",
            queue: {
              ...queue,
              pendingCount: 0,
              selectedResultId: null,
              nextResultId: null,
            },
          },
          detail: null,
        }}
      />,
    );
    expect(screen.getByRole("link", { name: "Exit Run 2" })).toBeVisible();
    await act(async () => {
      settle({ status: "success", navigationUnavailable: true });
    });
  });

  it("preserves saved truth and hides Approve when next-candidate navigation fails", async () => {
    approveAction.mockResolvedValueOnce({
      status: "success",
      navigationUnavailable: true,
    });
    renderWithIntl(review());
    await clickApprove();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Approval recorded. Reload this run to continue to the next candidate.",
    );
    expect(
      screen.queryByRole("button", { name: "Approve" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Approval was not recorded"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Synthetic Candidate" }),
    ).toBeVisible();
  });

  it.each(["approve", "reject"] as const)(
    "renders a stored %s decision truthfully without allowing another approval",
    (action) => {
      renderWithIntl(
        review({
          ...detail,
          candidacyLockVersion: "1",
          pipelineState: action === "approve" ? "cpl_approved" : "cpl_rejected",
          reviewDisposition: action === "approve" ? "approved" : "rejected",
          approvalAvailability: { available: false, reason: "already_decided" },
          decision: {
            id: "99999999-9999-4999-8999-999999999999",
            action,
            actorMemberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            occurredAt: new Date("2026-09-21T00:00:00Z"),
            feedback:
              action === "reject"
                ? {
                    id: "88888888-8888-4888-8888-888888888888",
                    sourceKind: "standard",
                    sourceCode: "too_senior",
                    sourceCatalogVersion: 1,
                    sourceItemId: null,
                    sourceVersionId: null,
                    sourceStableKey: null,
                    sourceText: "Too senior",
                    note: null,
                  }
                : null,
          },
        }),
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        action === "approve"
          ? "This candidate was approved into the Ready pool."
          : "This candidate was rejected in CPL review.",
      );
      expect(
        screen.queryByRole("button", { name: "Approve" }),
      ).not.toBeInTheDocument();
    },
  );

  it("keeps the selected approved profile visible after the final pending candidate is decided", () => {
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: {
            outcome: "no_pending_candidates",
            queue: {
              ...queue,
              pendingCount: 0,
              nextResultId: null,
              selectedReviewable: false,
              selectedPosition: null,
            },
          },
          detail: {
            outcome: "loaded",
            detail: {
              ...detail,
              reviewDisposition: "approved",
              approvalAvailability: {
                available: false,
                reason: "already_decided",
              },
              decision: {
                id: "99999999-9999-4999-8999-999999999999",
                action: "approve",
                actorMemberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                occurredAt: new Date("2026-09-21T00:00:00Z"),
                feedback: null,
              },
            },
          },
        }}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Synthetic Candidate" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Pending review is complete" }),
    ).toHaveFocus();
    expect(screen.queryByText(/1 of 0/)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "This candidate was approved into the Ready pool.",
    );
    expect(
      screen.queryByRole("button", { name: "Approve" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reject" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Skip for now" }),
    ).not.toBeInTheDocument();
  });
});

describe("candidate rejection controls", () => {
  beforeEach(() => {
    approveAction.mockReset();
    approveAction.mockResolvedValue({ status: "error", code: "unavailable" });
    rejectAction.mockReset();
    rejectAction.mockResolvedValue({ status: "error", code: "refused" });
  });

  const review = (selected: CandidateReviewDetail = detail) => (
    <ReviewScreen
      roleId="77777777-7777-4777-8777-777777777777"
      companyName="Company"
      roleTitle="Role"
      data={{
        queue: { outcome: "loaded", queue },
        detail: { outcome: "loaded", detail: selected },
      }}
    />
  );

  async function openRejection() {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
  }

  function rejectionSubmission(index: number) {
    const posted = rejectAction.mock.calls[index]?.[1];
    if (posted === undefined) throw new Error("Expected a rejection request.");
    return Object.fromEntries(posted.entries());
  }

  function cancelButton() {
    const button = screen
      .getAllByRole("button", { name: "Cancel" })
      .find((candidate) => candidate.textContent === "Cancel");
    if (button === undefined) throw new Error("Expected the Cancel button.");
    return button;
  }

  it.each([
    ["standard", detail, "Too senior", "standard"],
    [
      "Brain",
      {
        ...detail,
        rejectionReasons: {
          ...detail.rejectionReasons,
          brainVersionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          brain: [
            {
              itemId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              stableKey: "moves_too_often",
              text: "Moves too often",
            },
          ],
        },
      },
      "Moves too often",
      "brain",
    ],
  ] as const)(
    "submits a %s quick pick in the trigger click plus option click",
    async (_label, selected, option, kind) => {
      renderWithIntl(review(selected));
      await openRejection();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: option }));
      });
      expect(rejectAction).toHaveBeenCalledOnce();
      expect(rejectionSubmission(0).reasonKind).toBe(kind);
    },
  );

  it("cancel closes without submitting anything", async () => {
    renderWithIntl(review());
    await openRejection();
    await act(async () => {
      fireEvent.click(cancelButton());
    });
    expect(rejectAction).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("heading", {
        name: "Why are you rejecting this candidate?",
      }),
    ).not.toBeInTheDocument();
  });

  it("retains the exact note and request key after a rejected transport promise", async () => {
    rejectAction
      .mockRejectedValueOnce(new Error("synthetic transport failure"))
      .mockResolvedValueOnce({ status: "error", code: "refused" });
    renderWithIntl(review());
    await openRejection();
    fireEvent.change(screen.getByLabelText("Note or custom reason"), {
      target: { value: "Keep this exact context" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Too senior" }));
    });
    expect(
      await screen.findByText(/could not confirm whether the rejection/u),
    ).toBeVisible();
    expect(screen.getByLabelText("Note or custom reason")).toHaveValue(
      "Keep this exact context",
    );
    expect(cancelButton()).toBeDisabled();
    const first = rejectionSubmission(0);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Retry same request" }),
      );
    });
    expect(rejectionSubmission(1)).toEqual(first);
    expect(cancelButton()).toBeEnabled();
  });

  it("keeps a definitive refusal closable", async () => {
    renderWithIntl(review());
    await openRejection();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Too senior" }));
    });
    expect(
      await screen.findByText(/no longer eligible for rejection/u),
    ).toBeVisible();
    expect(cancelButton()).toBeEnabled();
  });

  it("lifts confirmed saved truth and suppresses both commands", async () => {
    rejectAction.mockResolvedValueOnce({
      status: "success",
      decision: {
        action: "reject",
        actorDisplayName: "Synthetic Operator",
        actorMemberId: "99999999-9999-4999-8999-999999999999",
        note: null,
        occurredAt: "2026-09-21T00:00:00.000Z",
        reasonText: "Too senior",
      },
    });
    renderWithIntl(review());
    await openRejection();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Too senior" }));
    });
    expect(await screen.findByText("Rejection recorded.")).toBeVisible();
    expect(
      screen.queryByRole("heading", {
        name: "Why are you rejecting this candidate?",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Approve" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reject" }),
    ).not.toBeInTheDocument();
  });
});
