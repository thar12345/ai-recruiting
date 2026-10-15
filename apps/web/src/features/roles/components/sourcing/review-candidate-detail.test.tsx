import { fireEvent, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: vi.fn(),
  rejectCandidateFromResultsAction: vi.fn(),
}));

import type { CriterionCorrectionDraft } from "@/features/roles/criterion-verdict-corrections";
import type {
  SourcingResultsDecisionPresentation,
  SourcingResultsDecisionView,
  SourcingResultsRowView,
  SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  ReviewCandidateDetail,
  type ReviewDetailStepper,
} from "./review-candidate-detail";
import type { CandidateProfileState } from "./use-candidate-profile";
import { WithDecisionSaves } from "./results-test-harness";
import type { RowCriterionCorrections } from "./use-criterion-corrections";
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

const decision: SourcingResultsDecisionView = {
  action: "approve",
  actorDisplayName: "Synthetic Operator",
  actorMemberId: "77777777-7777-4777-8777-777777777777",
  note: null,
  occurredAt: "2026-09-21T12:00:00.000Z",
  reasonText: null,
};

const riverRow: SourcingResultsRowView = {
  ...row,
  fullName: "River Bista",
  headline: "Senior SDR",
  linkedinUrl: "https://www.linkedin.com/in/river-bista",
  review: reviewRow(row.resultId, { profile: loaded() }),
};

const riverProfileState: CandidateProfileState = {
  profile: riverProfile,
  status: "loaded",
};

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

const checklistRow: SourcingResultsRowView = {
  ...riverRow,
  band: "match",
  checklistEvidence: {
    closeness: 1,
    judgement: { state: "none" },
    requirements: [
      {
        closeness: 1,
        evidence: emptyDetail,
        id: "sdr",
        judgement: null,
        status: "pass",
      },
      {
        closeness: 0.5,
        evidence: emptyDetail,
        id: "tenure",
        judgement: null,
        status: "near",
      },
      {
        closeness: 0,
        evidence: emptyDetail,
        id: "industry",
        judgement: null,
        status: "fail",
      },
      {
        closeness: null,
        evidence: emptyDetail,
        id: "age",
        judgement: null,
        status: "unverified",
      },
    ],
    evaluatorVersion: 1,
    schemaVersion: 6,
  },
  displayedScore: 83.2,
  evaluationKind: "checklist",
};
const labels = {
  age: "Age range",
  industry: "Industry",
  sdr: "SDR title",
  tenure: "Tenure",
};
const checklistRun: SourcingResultsRunView = {
  ...run,
  judgementCriteriaCount: 0,
  kind: "checklist",
};

const presentation: SourcingResultsDecisionPresentation = Object.freeze({
  band: "all",
  review: "all",
  tier: "all",
  score: "all",
  company: null,
  view: "focus",
  page: 1,
  pageSize: 25,
  ordinalOnPage: 1,
});

function renderDetail(
  props: Readonly<{
    corrections?: RowCriterionCorrections;
    correctionDrafts?: readonly CriterionCorrectionDraft[];
    notOnPage?: boolean;
    onBack?: () => void;
    onConfirm?: (resultId: string) => void;
    profileState?: CandidateProfileState;
    row?: SourcingResultsRowView;
    run?: SourcingResultsRunView;
    stepper?: Partial<ReviewDetailStepper>;
  }> = {},
) {
  const headingRef = createRef<HTMLHeadingElement>();
  const shown = props.row ?? riverRow;
  const result = renderWithIntl(
    <WithDecisionSaves rows={[shown]}>
      <ReviewCandidateDetail
        asOfUtc="2026-01-15"
        correctionDrafts={props.correctionDrafts ?? []}
        corrections={
          props.corrections ?? {
            drafts: new Map(),
            editable: false,
            onChange: vi.fn(),
          }
        }
        headingRef={headingRef}
        notOnPage={props.notOnPage ?? false}
        onBack={props.onBack ?? vi.fn()}
        onConfirm={props.onConfirm ?? vi.fn()}
        presentation={presentation}
        profileState={props.profileState ?? riverProfileState}
        requirementLabels={labels}
        review={reviewRun}
        roleId={roleId}
        row={shown}
        run={props.run ?? run}
        stepper={{
          hasNext: true,
          hasPrevious: true,
          nextHint: null,
          onStep: vi.fn(),
          previousHint: null,
          ...props.stepper,
        }}
        threadId={threadId}
      />
    </WithDecisionSaves>,
  );
  return { ...result, headingRef };
}

const pane = () =>
  within(screen.getByRole("region", { name: "Selected candidate" }));

describe("ReviewCandidateDetail", () => {
  it("names the candidate in a focusable heading with headline, location and score", () => {
    const { headingRef } = renderDetail();
    const heading = pane().getByRole("heading", {
      level: 3,
      name: "River Bista",
    });
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(headingRef.current).toBe(heading);
    expect(pane().getByText("Senior SDR")).toBeInTheDocument();
    expect(
      pane().getByText("New York, New York, United States"),
    ).toBeInTheDocument();
    expect(pane().getByText("79.9999")).toBeInTheDocument();
  });

  it("links the LinkedIn profile in a new tab", () => {
    renderDetail();
    const link = pane().getByRole("link", {
      name: "LinkedIn profile for River Bista",
    });
    expect(link).toHaveAttribute(
      "href",
      "https://www.linkedin.com/in/river-bista",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
  });

  it("lists each checklist requirement as text beside its own icon", () => {
    renderDetail({ row: checklistRow, run: checklistRun });
    expect(
      pane().getByRole("heading", { level: 4, name: "Against your checklist" }),
    ).toBeInTheDocument();
    const section = pane()
      .getByRole("heading", { name: "Against your checklist" })
      .closest("section")!;
    const items = within(section).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "SDR title · Met",
      "Tenure · Near",
      "Industry · Not met",
      "Age range · Not known",
    ]);
    for (const item of items) {
      expect(item.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    }
    expect(pane().getByText("83.2")).toBeInTheDocument();
    expect(pane().getByText("Score")).toBeInTheDocument();
  });

  it("shows Match, Tier and Reason for a run with no checklist", () => {
    renderDetail();
    expect(
      pane().queryByRole("heading", { name: "Against your checklist" }),
    ).toBeNull();
    expect(pane().getByText("Match")).toBeInTheDocument();
    expect(pane().getByText("Tier")).toBeInTheDocument();
    expect(pane().getByText("Tier 2")).toBeInTheDocument();
    expect(pane().getByText("Reason")).toBeInTheDocument();
    expect(pane().getByText("Strong match")).toBeInTheDocument();
  });

  it("leaves Reason out of a run with no judgement criteria", () => {
    renderDetail({ run: { ...run, judgementCriteriaCount: 0 } });
    expect(pane().queryByText("Reason")).toBeNull();
    expect(pane().getByText("Tier 2")).toBeInTheDocument();
  });

  it("shows trajectory and tenure beside experience and education", () => {
    renderDetail();
    expect(pane().getByText(/Steady growth/u)).toBeInTheDocument();
    expect(pane().getByText(/avg 2\.9 yrs/u)).toBeInTheDocument();
    expect(
      pane().getByRole("heading", { level: 4, name: "Recent experience" }),
    ).toBeInTheDocument();
    expect(
      pane().getByRole("heading", { level: 4, name: "Education" }),
    ).toBeInTheDocument();
    expect(pane().getByText("Baruch College")).toBeInTheDocument();
  });

  it("holds the profile's place with a skeleton and a status while it is read, keeping the header and controls", () => {
    renderDetail({ profileState: { status: "loading" } });

    expect(
      pane().getByRole("heading", { name: "River Bista" }),
    ).toBeInTheDocument();
    expect(pane().getByRole("status")).toHaveTextContent("Loading profile");
    expect(
      pane().queryByText("Profile details aren't available right now"),
    ).toBeNull();
    expect(pane().queryByRole("heading", { name: "Education" })).toBeNull();
    expect(pane().queryByText("New York, New York, United States")).toBeNull();
    expect(
      pane().getByRole("button", { name: "Approve and next" }),
    ).toBeInTheDocument();
  });

  it("draws the profile from the state it is given, not from the row", () => {
    renderDetail({
      row: { ...riverRow, review: reviewRow(row.resultId, { profile: null }) },
    });

    expect(pane().getByRole("status")).toBeEmptyDOMElement();
    expect(pane().getByText("Baruch College")).toBeInTheDocument();
  });

  it("keeps the header and controls when the profile is unavailable", () => {
    renderDetail({ profileState: { status: "unavailable" } });
    expect(
      pane().getByRole("heading", { name: "River Bista" }),
    ).toBeInTheDocument();
    expect(
      pane().getByText("Profile details aren't available right now"),
    ).toBeInTheDocument();
    expect(pane().queryByRole("heading", { name: "Education" })).toBeNull();
    expect(
      pane().getByRole("button", { name: "Approve and next" }),
    ).toBeInTheDocument();
  });

  it("says where an undecided candidate stands, in words with an icon", () => {
    renderDetail();
    const status = pane().getByText("Undecided · eligible");
    expect(status.closest("p")?.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("links an Also-in status to the existing candidacy and offers no action", () => {
    renderDetail({
      row: {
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
      },
    });
    expect(
      pane().getByRole("link", { name: "“Fintech SDRs”" }),
    ).toBeInTheDocument();
    expect(
      pane().queryByRole("button", { name: /Approve|Reject/u }),
    ).toBeNull();
  });

  it("swaps the status line for the stored decision once decided", () => {
    renderDetail({
      row: {
        ...riverRow,
        review: reviewRow(row.resultId, {
          decision,
          profile: loaded(),
          reviewable: false,
          reviewDisposition: "approved",
          unavailableReason: "already_decided",
        }),
      },
    });
    expect(pane().queryByText("Undecided · eligible")).toBeNull();
    expect(
      pane().getByText("Approved · in the Ready pool"),
    ).toBeInTheDocument();
    expect(
      pane().getByText("by Synthetic Operator · Sep 21, 2026"),
    ).toBeInTheDocument();
    expect(pane().queryByRole("button", { name: /Approve/u })).toBeNull();
  });

  it("puts the decision controls last", () => {
    renderDetail();
    const section = screen.getByRole("region", { name: "Selected candidate" });
    const approve = pane().getByRole("button", { name: "Approve and next" });
    const education = pane().getByRole("heading", { name: "Education" });
    expect(
      education.compareDocumentPosition(approve) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(section.lastElementChild).toContainElement(approve);
  });

  it("goes back to the list", () => {
    const onBack = vi.fn();
    renderDetail({ onBack });
    fireEvent.click(pane().getByRole("button", { name: "Back to candidates" }));
    expect(onBack).toHaveBeenCalledOnce();
    expect(
      pane().getByRole("button", { name: "Back to candidates" }),
    ).toHaveClass("lg:hidden");
  });

  it("steps to the previous and the next candidate", () => {
    const onStep = vi.fn();
    renderDetail({ stepper: { onStep } });
    fireEvent.click(pane().getByRole("button", { name: "Previous candidate" }));
    fireEvent.click(pane().getByRole("button", { name: "Next candidate" }));
    expect(onStep.mock.calls).toEqual([[-1], [1]]);
  });

  it.each([
    ["first", { hasPrevious: false }, "Previous candidate"],
    ["last", { hasNext: false }, "Next candidate"],
  ])(
    "disables the step that has no candidate on the %s row",
    (_row, stepper, name) => {
      renderDetail({ stepper });
      expect(pane().getByRole("button", { name })).toBeDisabled();
    },
  );

  it("notes a candidate named by the address that is not on this page", () => {
    renderDetail({ notOnPage: true });
    expect(
      pane().getByText(
        "That candidate isn't on this page, so the first undecided candidate is shown.",
      ),
    ).toBeInTheDocument();
  });

  it("says nothing of a missing candidate otherwise", () => {
    renderDetail();
    expect(pane().queryByText(/isn't on this page/u)).toBeNull();
  });

  it("uses the profile photo's initials as the fallback avatar", () => {
    renderDetail({
      profileState: {
        profile: { ...riverProfile, photoUrl: null },
        status: "loaded",
      },
    });
    expect(pane().getByText("RB")).toBeInTheDocument();
  });
});
