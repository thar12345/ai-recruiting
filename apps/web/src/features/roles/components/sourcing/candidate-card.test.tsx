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

import type { CandidateReviewProfile } from "@provena/application";
import type {
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
  SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { approveThroughDialog } from "./approve-through-dialog";
import { CandidateCard } from "./candidate-card";
import {
  reviewRow,
  reviewRun,
  roleId,
  row,
  run,
  threadId,
} from "./results-test-fixtures";

const noEvidence = {
  invalidWithinLimitCount: 0,
  omittedByLimitCount: 0,
  receivedCount: 0,
};
const riverProfile: CandidateReviewProfile = {
  collectionEvidence: {
    currentEmployment: noEvidence,
    pastEmployment: noEvidence,
    schools: noEvidence,
  },
  currentCompanyName: "Rippling",
  currentEmployment: [
    {
      employerName: "Rippling",
      endDate: null,
      startDate: { precision: "month", value: "2025-10" },
      title: "Senior Sales Development Representative",
    },
  ],
  currentTitle: "Senior Sales Development Representative",
  fullName: "River Bista",
  headline: "Senior SDR",
  linkedinUrl: "https://www.linkedin.com/in/river-bista",
  location: "New York, New York, United States",
  pastEmployment: [
    {
      employerName: "Rippling",
      endDate: { precision: "month", value: "2025-10" },
      startDate: { precision: "month", value: "2024-07" },
      title: "Sales Development Representative",
    },
    {
      employerName: "Ping Identity",
      endDate: { precision: "month", value: "2023-11" },
      startDate: { precision: "month", value: "2022-04" },
      title: "Associate Account Manager",
    },
    {
      employerName: "Ping Identity",
      endDate: { precision: "month", value: "2022-04" },
      startDate: { precision: "month", value: "2021-09" },
      title: "Outbound Sales Development Representative",
    },
    {
      employerName: "Ping Identity",
      endDate: { precision: "month", value: "2021-09" },
      startDate: { precision: "month", value: "2021-06" },
      title: "Inbound Sales Development Representative",
    },
  ],
  photoUrl: "https://images.example.test/river.jpg",
  richerDetailsSaved: true,
  schools: [
    {
      degree: "Bachelor of Arts - BA",
      degreeTruncated: false,
      description: null,
      descriptionTruncated: false,
      endDate: { precision: "year", value: "2021" },
      location: "New York",
      locationTruncated: false,
      name: "Baruch College",
      startDate: { precision: "year", value: "2017" },
    },
  ],
};

function loaded(profile: CandidateReviewProfile = riverProfile) {
  return { profile, schemaVersion: 4, status: "loaded" as const };
}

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

function Harness(
  props: Readonly<{
    row?: SourcingResultsRowView;
    run?: SourcingResultsRunView;
    review?: SourcingResultsReviewRunView | null;
    requirementLabels?: Readonly<Record<string, string>>;
  }>,
) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <CandidateCard
      asOfUtc="2026-01-15"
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
      row={props.row ?? riverRow}
      run={props.run ?? run}
      t={t}
      threadId={threadId}
    />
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

    const experience = card
      .getByRole("heading", { name: "Recent experience" })
      .closest("section")!;
    const employers = within(experience)
      .getAllByText(/^(Rippling|Ping Identity)$/u)
      .filter((element) => element.classList.contains("font-medium"))
      .map((element) => element.textContent);
    expect(employers).toEqual(["Rippling", "Ping Identity"]);
    for (const range of [
      "Oct 2025 → Now (4 mos)",
      "Jul 2024 → Oct 2025 (1 yr 4 mos)",
      "Apr 2022 → Nov 2023 (1 yr 8 mos)",
      "Sep 2021 → Apr 2022 (8 mos)",
      "Jun 2021 → Sep 2021 (4 mos)",
    ]) {
      expect(within(experience).getByText(range)).toBeInTheDocument();
    }

    const education = card
      .getByRole("heading", { name: "Education" })
      .closest("section")!;
    expect(within(education).getByText("Baruch College")).toBeInTheDocument();
    expect(within(education).getByText("2017 → 2021")).toBeInTheDocument();
    expect(
      within(education).getByText("Bachelor of Arts - BA"),
    ).toBeInTheDocument();
    expect(within(education).getByText("New York")).toBeInTheDocument();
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
      expect(
        container.querySelector('img[data-slot="avatar-image"]'),
      ).toBeNull();
      expect(preloads).toEqual([]);
    });
  });

  it("says an older snapshot's details were not saved", () => {
    renderWithIntl(
      <Harness
        row={{
          ...riverRow,
          review: reviewRow(row.resultId, {
            profile: loaded({
              ...riverProfile,
              currentEmployment: [],
              pastEmployment: [],
              richerDetailsSaved: false,
              schools: [],
            }),
          }),
        }}
      />,
    );
    expect(
      screen.getByText(
        "Degree, location, and school description details were not saved in this older profile.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("No education saved")).toBeInTheDocument();
    expect(screen.getByText("No work history saved")).toBeInTheDocument();
  });

  it("renders the description as text and notes shortened source text", () => {
    const description = "Robotics lab\n<a href='https://x.example'>Society</a>";
    renderWithIntl(
      <Harness
        row={{
          ...riverRow,
          review: reviewRow(row.resultId, {
            profile: loaded({
              ...riverProfile,
              schools: [
                {
                  ...riverProfile.schools[0]!,
                  description,
                  descriptionTruncated: true,
                },
              ],
            }),
          }),
        }}
      />,
    );
    const rendered = screen.getByText(
      (_content, element) =>
        element?.tagName === "P" && element.textContent === description,
    );
    expect(rendered).toHaveClass("whitespace-pre-wrap");
    expect(screen.queryByRole("link", { name: "Society" })).toBeNull();
    expect(
      screen.getByText("Saved source text was shortened by Provena."),
    ).toBeVisible();
  });

  it("names omitted and unreadable entries", () => {
    renderWithIntl(
      <Harness
        row={{
          ...riverRow,
          review: reviewRow(row.resultId, {
            profile: loaded({
              ...riverProfile,
              collectionEvidence: {
                ...riverProfile.collectionEvidence,
                pastEmployment: {
                  invalidWithinLimitCount: 1,
                  omittedByLimitCount: 2,
                  receivedCount: 7,
                },
              },
            }),
          }),
        }}
      />,
    );
    expect(
      screen.getByText(
        "2 additional returned entries were omitted by the saved-profile limit.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "1 returned entry was incomplete or unreadable and could not be saved.",
      ),
    ).toBeInTheDocument();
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
      ["Rejected", "Too senior", "by Synthetic Operator · Sep 21, 2026"],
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
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    renderWithIntl(<Harness />);
    await approveThroughDialog(
      within(article()).getByRole("button", { name: "Approve" }),
    );
    const card = within(article());
    expect(card.getByText("Approved")).toBeInTheDocument();
    expect(card.getByRole("status")).toBeInTheDocument();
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
