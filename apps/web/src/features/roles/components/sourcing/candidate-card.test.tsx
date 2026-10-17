import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useTranslations } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  reject: vi.fn(),
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: mocks.approve,
  rejectCandidateFromResultsAction: mocks.reject,
}));

import type {
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
  SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { approveThroughDialog } from "./approve-through-dialog";
import { CandidateCard } from "./candidate-card";
import { WithDecisionSaves } from "./results-test-harness";
import {
  loaded,
  reviewRow,
  reviewRun,
  riverProfile,
  roleId,
  row,
  run,
  threadId,
} from "./results-test-fixtures";

const riverRow: SourcingResultsRowView = {
  ...row,
  fullName: "River Bista",
  headline: "Senior SDR",
  linkedinUrl: "https://www.linkedin.com/in/river-bista",
  review: reviewRow(row.resultId, { profile: loaded() }),
};

const decision = {
  action: "approve" as const,
  actorDisplayName: "Synthetic Operator",
  actorMemberId: "77777777-7777-4777-8777-777777777777",
  note: null,
  occurredAt: "2026-09-21T12:00:00.000Z",
  reasonText: null,
};

const focusHref = `/roles/${roleId}/sourcing?candidate=${row.resultId}`;

function Harness(
  props: Readonly<{
    row?: SourcingResultsRowView;
    run?: SourcingResultsRunView;
    review?: SourcingResultsReviewRunView | null;
    requirementLabels?: Readonly<Record<string, string>>;
  }>,
) {
  const t = useTranslations("Product.Role.sourcing");
  const shown = props.row ?? riverRow;
  return (
    <WithDecisionSaves rows={[shown]}>
      <CandidateCard
        asOfUtc="2026-01-15"
        focusHref={focusHref}
        presentation={{
          band: "near_miss",
          review: "undecided",
          tier: "all",
          score: "all",
          company: "name:Ramp",
          view: "cards",
          page: 3,
          pageSize: 50,
          ordinalOnPage: 7,
        }}
        requirementLabels={props.requirementLabels ?? {}}
        review={props.review === undefined ? reviewRun : props.review}
        roleId={roleId}
        row={shown}
        run={props.run ?? run}
        t={t}
        threadId={threadId}
      />
    </WithDecisionSaves>
  );
}

function article(name = "River Bista") {
  return screen.getByRole("article", { name });
}

beforeEach(() => {
  mocks.approve.mockReset();
  mocks.reject.mockReset();
});

describe("CandidateCard", () => {
  it("renders a v4 profile in every section", () => {
    renderWithIntl(<Harness />);
    const card = within(article());
    expect(
      card.getByRole("heading", { level: 3, name: "River Bista" }),
    ).toBeInTheDocument();
    expect(card.getByText("Senior SDR")).toBeInTheDocument();
    expect(
      card.getByText("New York, New York, United States"),
    ).toBeInTheDocument();
    const link = card.getByRole("link", {
      name: "LinkedIn profile for River Bista",
    });
    expect(link).toHaveAttribute(
      "href",
      "https://www.linkedin.com/in/river-bista",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
    expect(link).toHaveTextContent("LinkedIn");

    const evidence = card
      .getByRole("heading", { name: "Match evidence" })
      .closest("section")!;
    const terms = within(evidence)
      .getAllByRole("term")
      .map((term) => term.textContent);
    expect(terms).toEqual([
      "Match",
      "Tier",
      "Reason",
      "Growth trajectory",
      "Tenure",
    ]);
    expect(within(evidence).getByText("79.9999")).toBeInTheDocument();
    expect(within(evidence).getByText("Tier 2")).toBeInTheDocument();
    expect(within(evidence).getByText("Strong match")).toBeInTheDocument();

    expect(
      card.getByRole("heading", { name: "Recent experience" }),
    ).toBeInTheDocument();
    expect(
      card.getByRole("heading", { name: "Education" }),
    ).toBeInTheDocument();
    expect(card.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(card.getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });

  it("shows the saved tenure and trajectory evidence beside the score", () => {
    renderWithIntl(<Harness />);
    const evidence = within(article())
      .getByRole("heading", { name: "Match evidence" })
      .closest("section")!;
    expect(within(evidence).getByText(/Steady growth/u)).toBeInTheDocument();
    expect(within(evidence).getByText(/avg 2\.9 yrs/u)).toBeInTheDocument();
  });

  describe("provider photo", () => {
    const photoUrl = "https://images.example.test/river.jpg";
    // The fixture's Rippling stints carry a domain, so the experience list
    // preloads that employer's favicon after the photo, also with no referrer.
    const employerLogo = {
      referrerPolicy: "no-referrer",
      src: "https://rippling.example/favicon.ico",
    };
    const photoSelector = `img[data-slot="avatar-image"][src="${photoUrl}"]`;
    let preloads: { referrerPolicy: string; src: string }[];

    beforeEach(() => {
      preloads = [];
      // jsdom never loads an image, and Base UI mounts the `<img>` only once
      // its own preload reports `load`, so stand in for the preload.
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

    it("shows the photo without a referrer and hides the initials", async () => {
      const { container } = renderWithIntl(<Harness />);
      await waitFor(() => {
        expect(container.querySelector(photoSelector)).not.toBeNull();
      });
      const image = container.querySelector(photoSelector);
      expect(image).toHaveAttribute("src", photoUrl);
      expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
      expect(image).toHaveAttribute("decoding", "async");
      expect(image).toHaveAttribute("alt", "");
      expect(preloads).toEqual([
        { referrerPolicy: "no-referrer", src: photoUrl },
        employerLogo,
      ]);
      expect(screen.queryByText("RB")).not.toBeInTheDocument();
    });

    it("keeps the initials when the provider saved no photo", () => {
      const { container } = renderWithIntl(
        <Harness
          row={{
            ...riverRow,
            review: reviewRow(row.resultId, {
              profile: loaded({ ...riverProfile, photoUrl: null }),
            }),
          }}
        />,
      );
      expect(screen.getByText("RB")).toBeVisible();
      expect(container.querySelector(photoSelector)).toBeNull();
      expect(preloads).toEqual([employerLogo]);
    });
  });

  it("shows a checklist run's score and Why chips", () => {
    const emptyDetail = {
      ageBasis: null,
      companyHeadcount: null,
      companyRoundOn: null,
      companyStage: null,
      definitionId: null,
      employer: null,
      estimatedAge: null,
      graduationYear: null,
      growthMeasured: null,
      growthPctPerYear: null,
      inferredGender: null,
      months: null,
      promotions: null,
      stageMeasured: null,
      truncated: null,
      years: null,
    };
    renderWithIntl(
      <Harness
        requirementLabels={{ "req-1": "SDR title" }}
        row={{
          ...riverRow,
          band: "match",
          checklistEvidence: {
            evaluatorVersion: 1,
            closeness: 1,
            judgement: { state: "none" },
            requirements: [
              {
                closeness: 1,
                evidence: emptyDetail,
                id: "req-1",
                judgement: null,
                status: "pass",
              },
            ],
            schemaVersion: 6,
          },
          displayedScore: 83.2,
          evaluationKind: "checklist",
        }}
        run={{ ...run, judgementCriteriaCount: 0, kind: "checklist" }}
      />,
    );
    const card = within(article());
    const terms = card.getAllByRole("term").map((term) => term.textContent);
    expect(terms).toContain("Score");
    expect(terms).toContain("Why");
    expect(terms).not.toContain("Tier");
    expect(card.getByText("83.2")).toBeInTheDocument();
    expect(card.getByText("SDR title · Met")).toBeInTheDocument();
  });

  it.each([
    [
      "a duplicate row",
      {
        alsoIn: {
          decision: "approved" as const,
          runId: "44444444-4444-4444-8444-444444444444",
          runNumber: 3,
          strategyId: "88888888-8888-4888-8888-888888888888",
          threadNumber: 2,
          threadTitle: "Fintech SDRs",
        },
        eligibility: "duplicate" as const,
        review: null,
      },
      ["Also in “Fintech SDRs” · Approved"],
    ],
    [
      "an awaiting row",
      { eligibility: "awaiting_judgement" as const, review: null },
      ["Scoring…"],
    ],
    [
      "a suppressed row",
      {
        eligibility: "suppressed" as const,
        review: reviewRow(row.resultId, {
          reviewable: false,
          unavailableReason: "suppressed",
        }),
      },
      ["Suppressed"],
    ],
    [
      "a decided row",
      {
        review: reviewRow(row.resultId, {
          decision: {
            ...decision,
            action: "reject" as const,
            reasonText: "Too senior",
          },
          reviewable: false,
          reviewDisposition: "rejected",
        }),
      },
      ["Rejected · Too senior", "by Synthetic Operator · Sep 21, 2026"],
    ],
    [
      "an approved row",
      {
        review: reviewRow(row.resultId, {
          decision,
          reviewable: false,
          reviewDisposition: "approved",
        }),
      },
      ["Approved · in the Ready pool", "by Synthetic Operator · Sep 21, 2026"],
    ],
    [
      "an undecided row that cannot be decided",
      {
        review: reviewRow(row.resultId, {
          reviewable: false,
          unavailableReason: "role_inactive",
        }),
      },
      ["Undecided · eligible"],
    ],
  ])("fills the footer for %s", (_label, overrides, texts) => {
    renderWithIntl(<Harness row={{ ...riverRow, ...overrides }} />);
    const card = within(article());
    const footer = article().querySelector('[data-slot="card-footer"]');
    for (const text of texts) {
      expect(footer).toHaveTextContent(text);
    }
    expect(card.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(card.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("never says Ready to publish beside an undecided or rejected candidate", () => {
    for (const review of [
      reviewRow(row.resultId),
      reviewRow(row.resultId, { reviewable: false }),
      reviewRow(row.resultId, {
        decision: { ...decision, action: "reject" as const },
        reviewable: false,
        reviewDisposition: "rejected",
      }),
    ]) {
      const { unmount } = renderWithIntl(
        <Harness row={{ ...riverRow, review }} />,
      );
      expect(screen.queryByText(/Ready to publish/u)).toBeNull();
      unmount();
    }
  });

  it("shows an undecided candidate's status beside an icon and offers Approve and Reject", () => {
    renderWithIntl(<Harness />);
    const card = within(article());
    expect(card.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(card.getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });

  it("draws the status of a card with no controls with a decorative icon", () => {
    renderWithIntl(
      <Harness
        row={{
          ...riverRow,
          review: reviewRow(row.resultId, {
            decision,
            reviewable: false,
            reviewDisposition: "approved",
          }),
        }}
      />,
    );
    const footer = article().querySelector('[data-slot="card-footer"]');
    expect(footer?.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("links the name to the Focus view with that candidate selected", () => {
    renderWithIntl(<Harness />);
    const link = within(article()).getByRole("link", { name: "River Bista" });
    expect(link).toHaveAttribute("href", focusHref);
    expect(link.closest("h3")).not.toBeNull();
    const hint = document.getElementById(
      link.getAttribute("aria-describedby") ?? "",
    );
    expect(hint).toHaveTextContent("Opens this candidate in the Focus view");
    expect(hint).toHaveClass("sr-only");
    // The card keeps its plain name; the hint is a description, not a label.
    expect(screen.getByRole("article", { name: "River Bista" })).toBe(
      article(),
    );
  });

  it("links a duplicate row to the existing candidacy", () => {
    renderWithIntl(
      <Harness
        row={{
          ...riverRow,
          alsoIn: {
            decision: "approved",
            runId: "44444444-4444-4444-8444-444444444444",
            runNumber: 3,
            strategyId: "88888888-8888-4888-8888-888888888888",
            threadNumber: 2,
            threadTitle: "Fintech SDRs",
          },
          eligibility: "duplicate",
          review: null,
        }}
      />,
    );
    expect(
      screen.getByRole("link", { name: "“Fintech SDRs”" }),
    ).toBeInTheDocument();
  });

  it.each([
    [
      "an unsupported profile",
      { profile: { status: "unsupported_profile" as const } },
      reviewRun,
      true,
    ],
    ["no profile", { profile: null }, reviewRun, true],
    ["no review facet", null, null, false],
  ])(
    "keeps the header, evidence and controls when it has %s",
    (_label, reviewOverrides, runFacet, hasButtons) => {
      renderWithIntl(
        <Harness
          review={runFacet}
          row={{
            ...riverRow,
            review:
              reviewOverrides === null
                ? null
                : reviewRow(row.resultId, reviewOverrides),
          }}
        />,
      );
      const card = within(article());
      expect(
        card.getByRole("heading", { name: "River Bista" }),
      ).toBeInTheDocument();
      expect(card.getByText("Senior SDR")).toBeInTheDocument();
      expect(
        card.getByRole("heading", { name: "Match evidence" }),
      ).toBeInTheDocument();
      expect(
        card.getByText("Profile details aren't available right now"),
      ).toBeInTheDocument();
      expect(
        card.queryByRole("heading", { name: "Recent experience" }),
      ).toBeNull();
      expect(card.queryByRole("heading", { name: "Education" })).toBeNull();
      expect(card.queryByRole("button", { name: "Approve" }) !== null).toBe(
        hasButtons,
      );
    },
  );

  it("offers no control when the run's review read failed, whatever the row says", () => {
    renderWithIntl(<Harness review={null} />);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByText("Recent experience")).toBeInTheDocument();
  });

  it("approves from the card", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    renderWithIntl(<Harness />);
    await approveThroughDialog(
      within(article()).getByRole("button", { name: "Approve" }),
    );
    const card = within(article());
    expect(
      card.getByText("Approved · Strong trajectory · in the Ready pool"),
    ).toBeInTheDocument();
    // Focus follows the controls to the decision that replaced them.
    expect(card.getByRole("status")).toHaveFocus();
    expect(mocks.approve).toHaveBeenCalledOnce();
    const posted = Object.fromEntries(
      (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
    );
    expect(posted).toMatchObject({
      candidacyId: row.candidacyId,
      expectedLockVersion: "0",
      expectedReviewDisposition: "pending",
      profileSnapshotId: riverRow.review?.profileSnapshotId,
      resultId: row.resultId,
      strategyVersionId: riverRow.review?.strategyVersionId,
    });
    expect(posted).toMatchObject({
      contextBand: "near_miss",
      contextCompany: "name:Ramp",
      contextOrdinalOnPage: "7",
      contextPage: "3",
      contextPageSize: "50",
      contextReview: "undecided",
      contextScore: "all",
      contextTier: "all",
      contextView: "cards",
    });
    // The action is answered after the card already shows the decision.
    await act(async () => {
      settle({ decision, status: "success" });
    });
  });

  it("holds a verdict correction on the card until Approve sends it", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    const criterionEvaluationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
    const emptyDetail = {
      ageBasis: null,
      companyHeadcount: null,
      companyRoundOn: null,
      companyStage: null,
      definitionId: null,
      employer: null,
      estimatedAge: null,
      graduationYear: null,
      growthMeasured: null,
      growthPctPerYear: null,
      inferredGender: null,
      months: null,
      promotions: null,
      stageMeasured: null,
      truncated: null,
      years: null,
    };
    renderWithIntl(
      <Harness
        requirementLabels={{ "req-1": "SDR title" }}
        row={{
          ...riverRow,
          band: "match",
          checklistEvidence: {
            evaluatorVersion: 1,
            closeness: 1,
            judgement: { state: "complete" },
            requirements: [
              {
                closeness: 1,
                evidence: emptyDetail,
                id: "req-1",
                judgement: { explanation: "Held the title.", verdict: "met" },
                status: "pass",
              },
            ],
            schemaVersion: 6,
          },
          evaluationKind: "checklist",
          review: reviewRow(row.resultId, {
            criteria: [
              {
                correction: null,
                criterionEvaluationId,
                judgeVerdict: "met",
                requirementId: "req-1",
                role: "requirement",
              },
            ],
            profile: loaded(),
          }),
        }}
        run={{ ...run, judgementCriteriaCount: 1, kind: "checklist" }}
      />,
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Disagree with the verdict for SDR title",
        }),
      );
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole("radio", { name: "Not met" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
    });
    await approveThroughDialog(
      within(article()).getByRole("button", { name: "Approve" }),
    );
    const posted = mocks.approve.mock.calls[0]?.[1] as FormData;
    expect(JSON.parse(String(posted.get("criterionCorrections")))).toEqual([
      { criterionEvaluationId, humanVerdict: "not", note: null },
    ]);
  });

  it("has no contact, overview, logo or bulk controls", () => {
    const { container } = renderWithIntl(<Harness />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(
      screen.queryByText(/Overview|Contact information|Maybe/u),
    ).toBeNull();
    expect(container.querySelectorAll("img")).toHaveLength(0);
  });
});
