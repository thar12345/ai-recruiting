import { act, fireEvent, screen, within } from "@testing-library/react";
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
  SourcingResultsDecisionPresentation,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
  SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { approveThroughDialog } from "@/features/roles/components/candidate-review/approve-through-dialog";
import { CandidateCard } from "./candidate-card";
import { WithDecisionSaves } from "@/features/roles/components/candidate-review/results-test-harness";
import {
  loaded,
  reviewRow,
  reviewRun,
  riverProfile,
  roleId,
  row,
  run,
  threadId,
} from "@/features/roles/components/candidate-review/results-test-fixtures";

const riverRow: SourcingResultsRowView = {
  ...row,
  fullName: "River Bista",
  headline: "Senior SDR",
  linkedinUrl: "https://www.linkedin.com/in/river-bista",
  location: riverProfile.location,
  photoUrl: riverProfile.photoUrl,
  review: reviewRow(row.resultId),
};

const profileFetch = vi.hoisted(() => vi.fn());
const profileUrl = `/api/roles/${roleId}/sourcing/profile?result=${row.resultId}&run=${run.id}`;
const profileBody = (profile: unknown = loaded()) => Response.json(profile);

const decision = {
  action: "approve" as const,
  actorDisplayName: "Synthetic Operator",
  actorMemberId: "77777777-7777-4777-8777-777777777777",
  note: null,
  occurredAt: "2026-09-21T12:00:00.000Z",
  reasonText: null,
};

const pagePresentation: SourcingResultsDecisionPresentation = {
  kind: "page",
  band: "near_miss",
  review: "all",
  tier: "all",
  score: "all",
  company: null,
  view: "cards",
  page: 3,
  pageSize: 100,
  ordinalOnPage: 7,
};
const chatPresentation: SourcingResultsDecisionPresentation = {
  kind: "chat",
  turnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  cardOrdinal: 4,
  cardsShown: 9,
  band: "match",
  promptVersionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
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
function evidence(
  requirements: readonly {
    id: string;
    status: "pass" | "near" | "fail" | "unverified";
    judgement?: {
      explanation: string;
      verdict: "met" | "partly" | "not" | "not_enough_evidence";
    };
  }[],
) {
  return {
    evaluatorVersion: 1,
    closeness: 1,
    judgement: { state: "none" as const },
    requirements: requirements.map((item) => ({
      closeness: 1,
      evidence: emptyDetail,
      id: item.id,
      judgement: item.judgement ?? null,
      status: item.status,
    })),
    schemaVersion: 6 as const,
  };
}
const checklistRun = {
  ...run,
  judgementCriteriaCount: 0,
  kind: "checklist" as const,
};
const labels = { "req-1": "SDR title", "req-2": "New York based" };

function Harness(
  props: Readonly<{
    row?: SourcingResultsRowView;
    run?: SourcingResultsRunView;
    review?: SourcingResultsReviewRunView;
    presentation?: SourcingResultsDecisionPresentation;
    nearMiss?: boolean;
    requirementLabels?: Readonly<Record<string, string>>;
  }>,
) {
  const t = useTranslations("Product.Role.sourcing");
  const shown = props.row ?? riverRow;
  return (
    <WithDecisionSaves rows={[shown]}>
      <CandidateCard
        asOfUtc="2026-01-15"
        nearMiss={props.nearMiss ?? false}
        presentation={props.presentation ?? pagePresentation}
        requirementLabels={props.requirementLabels ?? labels}
        review={props.review ?? reviewRun}
        roleId={roleId}
        row={shown}
        run={props.run ?? checklistRun}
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
  profileFetch.mockReset();
  profileFetch.mockImplementation(async () => profileBody());
  vi.stubGlobal("fetch", profileFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CandidateCard", () => {
  it("reads as a compact card: name, title at company, location, fit, LinkedIn and the decision", () => {
    renderWithIntl(
      <Harness
        row={{
          ...riverRow,
          band: "match",
          checklistEvidence: evidence([
            { id: "req-1", status: "pass" },
            { id: "req-2", status: "pass" },
          ]),
        }}
      />,
    );
    const card = within(article());
    expect(
      card.getByRole("heading", { level: 3, name: "River Bista" }),
    ).toBeInTheDocument();
    expect(card.getByText("Founding AE at Ramp")).toBeInTheDocument();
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
    expect(card.getByText("SDR title · Met")).toBeInTheDocument();
    expect(card.getByText("New York based · Met")).toBeInTheDocument();
    expect(card.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(card.getByRole("button", { name: "Reject" })).toBeInTheDocument();
    // A card links nowhere but LinkedIn: there is no Focus view to open.
    expect(card.getAllByRole("link")).toHaveLength(1);
  });

  it("names only the title or only the company when the other is not recorded", () => {
    renderWithIntl(
      <Harness row={{ ...riverRow, currentCompanyName: null }} run={run} />,
    );
    expect(within(article()).getByText("Founding AE")).toBeInTheDocument();
  });

  describe("details", () => {
    const openDetails = async () => {
      const toggle = within(article()).getByRole("button", {
        name: "Experience and education",
      });
      await act(async () => {
        fireEvent.click(toggle);
      });
      return toggle;
    };

    it("folds the experience and education behind one toggle and reads nothing until it opens", async () => {
      renderWithIntl(<Harness />);
      const card = within(article());
      expect(
        card.queryByRole("heading", { name: "Recent experience" }),
      ).toBeNull();
      const toggle = card.getByRole("button", {
        name: "Experience and education",
      });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(profileFetch).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.click(toggle);
      });

      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(
        await card.findByRole("heading", { name: "Recent experience" }),
      ).toBeInTheDocument();
      expect(
        card.getByRole("heading", { name: "Education" }),
      ).toBeInTheDocument();
      expect(profileFetch).toHaveBeenCalledExactlyOnceWith(profileUrl, {
        cache: "no-store",
        credentials: "same-origin",
        signal: expect.any(AbortSignal),
      });
    });

    it("says the experience and education are loading until the profile answers", async () => {
      let answer: (response: Response) => void = () => undefined;
      profileFetch.mockReturnValue(
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
      );
      renderWithIntl(<Harness />);

      await openDetails();

      const card = within(article());
      expect(card.getByRole("status")).toHaveTextContent(
        "Loading experience and education",
      );
      expect(
        article().querySelectorAll('[data-slot="skeleton"]').length,
      ).toBeGreaterThan(0);
      for (const skeleton of article().querySelectorAll(
        '[data-slot="skeleton"]',
      )) {
        expect(skeleton).toHaveClass("motion-reduce:animate-none");
      }
      expect(
        card.queryByRole("heading", { name: "Recent experience" }),
      ).toBeNull();

      await act(async () => {
        answer(profileBody());
      });

      expect(
        await card.findByRole("heading", { name: "Recent experience" }),
      ).toBeInTheDocument();
      expect(card.queryByText("Loading experience and education")).toBeNull();
    });

    it("does not read the profile again when the details are closed and opened", async () => {
      renderWithIntl(<Harness />);
      const toggle = await openDetails();
      await within(article()).findByRole("heading", {
        name: "Recent experience",
      });

      await act(async () => {
        fireEvent.click(toggle);
      });
      await act(async () => {
        fireEvent.click(toggle);
      });

      expect(
        within(article()).getByRole("heading", { name: "Recent experience" }),
      ).toBeInTheDocument();
      expect(profileFetch).toHaveBeenCalledOnce();
    });

    it("says the details could not be loaded and reads again when asked", async () => {
      profileFetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
      renderWithIntl(<Harness />);

      await openDetails();

      const card = within(article());
      expect(await card.findByRole("alert")).toHaveTextContent(
        "Experience and education couldn't be loaded.",
      );
      expect(
        card.queryByRole("heading", { name: "Recent experience" }),
      ).toBeNull();

      await act(async () => {
        fireEvent.click(card.getByRole("button", { name: "Try again" }));
      });

      // The button is gone as the read starts; focus is on the details, not
      // dropped to the page.
      expect(card.queryByRole("button", { name: "Try again" })).toBeNull();
      expect(
        card.getByRole("group", { name: "Experience and education" }),
      ).toHaveFocus();
      expect(
        await card.findByRole("heading", { name: "Recent experience" }),
      ).toBeInTheDocument();
      expect(
        card.getByRole("group", { name: "Experience and education" }),
      ).toHaveFocus();
      expect(card.queryByRole("alert")).toBeNull();
      expect(profileFetch).toHaveBeenCalledTimes(2);
    });

    it("treats an answer outside the contract as a failure", async () => {
      profileFetch.mockResolvedValueOnce(Response.json({ status: "other" }));
      renderWithIntl(<Harness />);

      await openDetails();

      expect(
        await within(article()).findByRole("button", { name: "Try again" }),
      ).toBeInTheDocument();
    });

    it.each([
      [
        "an unsupported profile",
        () => profileBody({ status: "unsupported_profile" }),
      ],
      [
        "a result the route does not find",
        () => new Response(null, { status: 404 }),
      ],
      ["a refusal", () => new Response(null, { status: 403 })],
    ])(
      "says the profile is unavailable, with no retry, for %s",
      async (_name, answer) => {
        profileFetch.mockImplementation(async () => answer());
        renderWithIntl(<Harness />);

        await openDetails();

        const card = within(article());
        expect(
          await card.findByText("Profile details aren't available right now"),
        ).toBeInTheDocument();
        expect(card.queryByRole("button", { name: "Try again" })).toBeNull();
      },
    );
  });

  it("names what a near miss falls short of in one muted line", () => {
    renderWithIntl(
      <Harness
        nearMiss
        row={{
          ...riverRow,
          band: "near_miss",
          checklistEvidence: evidence([
            { id: "req-1", status: "pass" },
            { id: "req-2", status: "near" },
          ]),
        }}
      />,
    );
    const card = within(article());
    expect(
      card.getByText("Falls short on New York based · Near"),
    ).toBeInTheDocument();
  });

  it("joins several shortfalls into one line and names a judged verdict in the judge's words", () => {
    renderWithIntl(
      <Harness
        nearMiss
        row={{
          ...riverRow,
          band: "near_miss",
          checklistEvidence: evidence([
            {
              id: "req-1",
              judgement: { explanation: "Adjacent work.", verdict: "partly" },
              status: "near",
            },
            { id: "req-2", status: "fail" },
          ]),
        }}
      />,
    );
    expect(
      within(article()).getByText(
        "Falls short on SDR title · Partly met and New York based · Not met",
      ),
    ).toBeInTheDocument();
  });

  it("names every requirement a near miss could not be confirmed on, apart from what it falls short of", () => {
    renderWithIntl(
      <Harness
        nearMiss
        requirementLabels={{
          ...labels,
          "req-3": "Comfortable with cold calling",
          "req-4": "Works in B2B SaaS",
        }}
        row={{
          ...riverRow,
          band: "near_miss",
          checklistEvidence: evidence([
            { id: "req-1", status: "pass" },
            { id: "req-2", status: "near" },
            {
              id: "req-3",
              judgement: {
                explanation: "The profile is silent.",
                verdict: "not_enough_evidence",
              },
              status: "unverified",
            },
            { id: "req-4", status: "unverified" },
          ]),
        }}
      />,
    );
    const card = within(article());
    expect(
      card.getByText("Falls short on New York based · Near"),
    ).toBeInTheDocument();
    expect(
      card.getByText(
        "Profile doesn’t say enough to confirm Comfortable with cold calling",
      ),
    ).toBeInTheDocument();
    // A code rule that lacked the data to be checked says nothing about the
    // profile, so it is not described as the profile's silence.
    expect(
      card.getByText("Not enough data to check Works in B2B SaaS"),
    ).toBeInTheDocument();
    expect(
      card.queryByText(/Profile doesn’t say enough to confirm .*B2B/u),
    ).toBeNull();
  });

  it("names only the unconfirmed requirements when a near miss falls short of none", () => {
    renderWithIntl(
      <Harness
        nearMiss
        row={{
          ...riverRow,
          band: "near_miss",
          checklistEvidence: evidence([
            { id: "req-1", status: "pass" },
            { id: "req-2", status: "unverified" },
          ]),
        }}
      />,
    );
    const card = within(article());
    expect(card.queryByText(/Falls short on/u)).toBeNull();
    expect(
      card.getByText("Not enough data to check New York based"),
    ).toBeInTheDocument();
    expect(card.queryByText(/Profile doesn’t say enough/u)).toBeNull();
  });

  it("adds no shortfall line to a match or to a near miss that fell short of nothing", () => {
    const passing = evidence([{ id: "req-1", status: "pass" }]);
    const { unmount } = renderWithIntl(
      <Harness
        row={{ ...riverRow, band: "match", checklistEvidence: passing }}
      />,
    );
    expect(within(article()).queryByText(/Falls short on/u)).toBeNull();
    unmount();
    renderWithIntl(
      <Harness
        nearMiss
        row={{ ...riverRow, band: "near_miss", checklistEvidence: passing }}
      />,
    );
    expect(within(article()).queryByText(/Falls short on/u)).toBeNull();
  });

  it("shows a run written before the checklist's match, tier and history facts", () => {
    renderWithIntl(<Harness run={run} />);
    const card = within(article());
    expect(card.getAllByRole("term").map((term) => term.textContent)).toEqual([
      "Match",
      "Tier",
      "Reason",
      "Growth trajectory",
      "Tenure",
    ]);
    expect(card.getByText("79.9999")).toBeInTheDocument();
    expect(card.getByText("Tier 2")).toBeInTheDocument();
  });

  it("says a banded row the judge has not resolved is not fully scored", () => {
    renderWithIntl(
      <Harness
        row={{
          ...riverRow,
          band: "match",
          checklistEvidence: evidence([{ id: "req-1", status: "pass" }]),
          notFullyScored: true,
        }}
      />,
    );
    expect(within(article()).getByText("Not fully scored")).toBeInTheDocument();
  });

  describe("provider photo", () => {
    const photoUrl = "https://images.example.test/river.jpg";
    const photoSelector = `img[data-slot="avatar-image"][src="${photoUrl}"]`;

    it("mounts a lazy photo without a referrer, then hides the initials once it loads", () => {
      const { container } = renderWithIntl(<Harness />);
      const image = container.querySelector(photoSelector)!;
      expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
      expect(image).toHaveAttribute("alt", "");
      expect(image).toHaveAttribute("loading", "lazy");
      expect(image).toHaveAttribute("decoding", "async");
      expect(image).toHaveAttribute("width", "40");
      expect(image).toHaveAttribute("height", "40");
      // The folded history draws no employer logo until it is opened.
      expect(container.querySelectorAll("img")).toHaveLength(1);
      expect(screen.getByText("RB")).toBeInTheDocument();

      fireEvent.load(image);

      expect(screen.queryByText("RB")).not.toBeInTheDocument();
    });

    it("keeps the initials when the photo fails to load, as an expired signed URL does", () => {
      const { container } = renderWithIntl(<Harness />);

      fireEvent.error(container.querySelector(photoSelector)!);

      expect(container.querySelector(photoSelector)).toBeNull();
      expect(screen.getByText("RB")).toBeVisible();
    });

    it("keeps the initials when the provider saved no photo, as an Exa profile does", () => {
      const { container } = renderWithIntl(
        <Harness row={{ ...riverRow, photoUrl: null }} />,
      );
      expect(screen.getByText("RB")).toBeVisible();
      expect(container.querySelector(photoSelector)).toBeNull();
    });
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
      "a row another run of this chat found",
      {
        alsoIn: {
          decision: "pending" as const,
          runId: "44444444-4444-4444-8444-444444444444",
          runNumber: 3,
          strategyId: threadId,
          threadNumber: 1,
          threadTitle: "Fintech SDRs",
        },
        eligibility: "duplicate" as const,
        review: null,
      },
      ["Also in Run 3 · Pending"],
    ],
    [
      "an awaiting row in a run that has ended",
      { eligibility: "awaiting_judgement" as const, review: null },
      ["Scoring incomplete"],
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

  describe("a row still awaiting the judge", () => {
    const awaiting = {
      ...riverRow,
      checklistEvidence: null,
      eligibility: "awaiting_judgement" as const,
      review: null,
      scoringState: "pending" as const,
    };

    it("reads Scoring… twice, with its loader, while the run is still evaluating", () => {
      const { container } = renderWithIntl(
        <Harness
          row={awaiting}
          run={{ ...checklistRun, status: "evaluating" }}
        />,
      );
      expect(screen.getAllByText("Scoring…")).toHaveLength(2);
      const loaders = container.querySelectorAll("svg.lucide-loader-circle");
      expect(loaders).toHaveLength(2);
      for (const loader of loaders) {
        expect(loader).toHaveClass(
          "animate-spin",
          "motion-reduce:animate-none",
        );
      }
      const footer = article().querySelector('[data-slot="card-footer"]');
      expect(footer?.querySelector("svg.lucide-loader-circle")).not.toBeNull();
      expect(footer?.querySelector("svg.lucide-circle-alert")).toBeNull();
    });

    it("reads one static Scoring incomplete, with no loader, once the run has failed in judging", () => {
      const { container } = renderWithIntl(
        <Harness row={awaiting} run={{ ...checklistRun, status: "failed" }} />,
      );
      expect(screen.queryByText("Scoring…")).toBeNull();
      expect(screen.getAllByText("Scoring incomplete")).toHaveLength(1);
      expect(container.querySelector("svg.lucide-loader-circle")).toBeNull();
      expect(container.querySelector(".animate-spin")).toBeNull();
    });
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

  it("decides an undecided duplicate on the earlier row and still says where it was surfaced (PRO-501)", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    renderWithIntl(
      <Harness
        row={{
          ...riverRow,
          alsoIn: {
            decision: "pending",
            runId: "44444444-4444-4444-8444-444444444444",
            runNumber: 1,
            strategyId: "88888888-8888-4888-8888-888888888888",
            threadNumber: 2,
            threadTitle: "Fintech SDRs",
          },
          candidacyId: null,
          eligibility: "duplicate",
          review: reviewRow(row.resultId, {
            decisionRow: {
              resultId: "99999999-9999-4999-8999-999999999990",
              runId: "44444444-4444-4444-8444-444444444444",
            },
          }),
        }}
      />,
    );
    const card = within(article());
    expect(card.getByText(/· Pending$/u)).toBeVisible();
    expect(card.getByRole("link", { name: "“Fintech SDRs”" })).toBeVisible();

    await approveThroughDialog(card.getByRole("button", { name: "Approve" }));

    expect(
      Object.fromEntries(
        (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
      ),
    ).toMatchObject({
      resultId: "99999999-9999-4999-8999-999999999990",
      runId: "44444444-4444-4444-8444-444444444444",
    });
    expect(
      card.getByText("Approved · Strong trajectory · in the Ready pool"),
    ).toBeInTheDocument();
    // Once decided the Also-in line gives way to the decision.
    expect(card.queryByText(/· Pending$/u)).toBeNull();
    expect(card.getByRole("status")).toHaveFocus();
  });

  it.each([
    ["a review facet", reviewRow(row.resultId), true],
    ["no review facet", null, false],
  ])(
    "keeps the header, the details toggle and the controls it has with %s",
    (_label, review, hasButtons) => {
      renderWithIntl(<Harness row={{ ...riverRow, review }} />);
      const card = within(article());
      expect(
        card.getByRole("heading", { name: "River Bista" }),
      ).toBeInTheDocument();
      expect(card.getByText("Founding AE at Ramp")).toBeInTheDocument();
      expect(
        card.getByRole("button", { name: "Experience and education" }),
      ).toBeInTheDocument();
      expect(card.queryByRole("button", { name: "Approve" }) !== null).toBe(
        hasButtons,
      );
    },
  );

  it("shows no location line and no photo when the face has neither", () => {
    const { container } = renderWithIntl(
      <Harness row={{ ...riverRow, location: null, photoUrl: null }} />,
    );
    expect(
      within(article()).queryByText("New York, New York, United States"),
    ).toBeNull();
    expect(container.querySelector('img[data-slot="avatar-image"]')).toBeNull();
  });

  it("approves from the card and stores where it sat in the page", async () => {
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
      contextSchemaVersion: "2",
      contextBand: "near_miss",
      contextOrdinalOnPage: "7",
      contextPage: "3",
      contextPageSize: "100",
      contextView: "cards",
    });
    // The action is answered after the card already shows the decision.
    await act(async () => {
      settle({ decision, status: "success" });
    });
  });

  it("stores a card in a chat turn as version 3 fields", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    renderWithIntl(<Harness presentation={chatPresentation} />);
    await approveThroughDialog(
      within(article()).getByRole("button", { name: "Approve" }),
    );
    const posted = Object.fromEntries(
      (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
    );
    expect(posted).toMatchObject({
      contextSchemaVersion: "3",
      contextTurnId:
        chatPresentation.kind === "chat" ? chatPresentation.turnId : "",
      contextCardOrdinal: "4",
      contextCardsShown: "9",
      contextBand: "match",
      contextView: "chat",
    });
  });

  it("holds a verdict correction on the card until Approve sends it", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    const criterionEvaluationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
    renderWithIntl(
      <Harness
        row={{
          ...riverRow,
          band: "match",
          checklistEvidence: {
            ...evidence([
              {
                id: "req-1",
                judgement: { explanation: "Held the title.", verdict: "met" },
                status: "pass",
              },
            ]),
            judgement: { state: "complete" as const },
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
        run={{ ...checklistRun, judgementCriteriaCount: 1 }}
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
    // The candidate's own photo is the only image: no employer logo.
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(container.querySelectorAll("img")[0]).toHaveAttribute(
      "src",
      riverProfile.photoUrl,
    );
  });
});
