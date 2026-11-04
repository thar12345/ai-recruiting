import { act, fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ label: vi.fn() }));
vi.mock("@/features/roles/sourcing-calibration-actions", () => ({
  labelSourcingSampleAction: mocks.label,
}));

import type { CandidateReviewProfile } from "@provena/application";
import englishMessages from "../../../../../messages/en.json";
import type { SourcingCalibrationData } from "@/features/roles/sourcing-calibration-data";
import type {
  SourcingCalibrationSampleView,
  SourcingCalibrationView,
} from "@/features/roles/sourcing-calibration-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { CalibrationCard } from "./calibration-card";

const copy = englishMessages.Product.Role.sourcing.calibration;
const verdicts = englishMessages.Product.Role.sourcing.results.why.verdict;
const roleId = "11111111-1111-4111-8111-111111111111";
const criterionOne = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const criterionTwo = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";

const noEvidence = {
  invalidWithinLimitCount: 0,
  omittedByLimitCount: 0,
  receivedCount: 0,
};
const profile: CandidateReviewProfile = {
  collectionEvidence: {
    currentEmployment: noEvidence,
    pastEmployment: noEvidence,
    schools: noEvidence,
  },
  currentCompanyName: "Rippling",
  currentEmployment: [
    {
      employerDomain: null,
      employerName: "Rippling",
      endDate: null,
      startDate: { precision: "month", value: "2025-10" },
      title: "Senior Engineer",
    },
  ],
  currentTitle: "Senior Engineer",
  fullName: "River Bista",
  headline: "Senior Engineer",
  linkedinUrl: null,
  location: "New York, United States",
  pastEmployment: [],
  photoUrl: null,
  richerDetailsSaved: true,
  schools: [],
};

function sample(
  index: number,
  overrides: Partial<SourcingCalibrationSampleView> = {},
): SourcingCalibrationSampleView {
  return {
    criteria: [
      {
        strategyCriterionId: criterionOne,
        text: "has worked on payments infrastructure",
      },
      { strategyCriterionId: criterionTwo, text: "Seems ambitious" },
    ],
    fullName: `Sample Person ${index}`,
    headline: "Engineer",
    linkedinUrl: null,
    profile,
    runNumber: 3,
    sampleId: `55555555-5555-4555-8555-55555555555${index}`,
    strategyVersionId: "66666666-6666-4666-8666-666666666666",
    ...overrides,
  };
}

function view(
  overrides: Partial<SourcingCalibrationView> = {},
): SourcingCalibrationView {
  const samples = overrides.samples ?? [sample(1), sample(2)];
  return {
    expiredCount: 0,
    labellable: true,
    labelledByYouCount: 0,
    remainingCount: samples.length,
    roleActive: true,
    roleBrainApproved: true,
    sampleCount: samples.length,
    samples,
    ...overrides,
  };
}

function ready(overrides: Partial<SourcingCalibrationView> = {}) {
  return {
    asOfUtc: "2026-10-12",
    status: "ready",
    view: view(overrides),
  } satisfies SourcingCalibrationData;
}

/** The frame holds which samples were labelled; this stands in for it. */
function CardInFrame({ data }: Readonly<{ data: SourcingCalibrationData }>) {
  const [labelled, setLabelled] = useState<readonly string[]>([]);
  return (
    <CalibrationCard
      data={data}
      labelled={labelled}
      onLabelled={(sampleId) =>
        setLabelled((previous) => [...previous, sampleId])
      }
      roleId={roleId}
    />
  );
}

function renderCard(data: SourcingCalibrationData) {
  return renderWithIntl(<CardInFrame data={data} />);
}

function articleFor(name: string) {
  return screen.getByRole("article", { name });
}

function pick(scope: HTMLElement, group: string, verdict: string) {
  fireEvent.click(
    within(within(scope).getByRole("group", { name: group })).getByRole(
      "radio",
      { name: verdict },
    ),
  );
}

function answerAll(scope: HTMLElement, wouldApprove = true) {
  pick(scope, "has worked on payments infrastructure", verdicts.met);
  pick(scope, "Seems ambitious", verdicts.notEnoughEvidence);
  pick(
    scope,
    copy.overall.legend,
    wouldApprove ? copy.overall.yes : copy.overall.no,
  );
}

describe("CalibrationCard", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("says labels never affect the pipeline and lists the samples in one column", () => {
    renderCard(ready());

    const region = screen.getByText(copy.description).parentElement!;
    expect(within(region).getByText(copy.description)).toBeVisible();
    expect(copy.description).toMatch(/never affect the pipeline/u);
    expect(
      within(region).getByText("2 left to label · 0 labelled by you"),
    ).toBeVisible();
    const list = within(region).getByRole("list", { name: copy.list });
    expect(within(list).getAllByRole("article")).toHaveLength(2);
    expect(
      within(list).getByRole("heading", { name: "Sample Person 1" }),
    ).toBeVisible();
  });

  it("never shows the band, rank, checklist evidence or a judge verdict on a sample", () => {
    renderCard(ready());
    const card = articleFor("Sample Person 1");

    for (const word of [
      "Match evidence",
      "Near miss",
      "Hidden",
      "Rank",
      "Why",
      "Tier",
      "Score",
    ]) {
      expect(within(card).queryByText(new RegExp(word, "u"))).toBeNull();
    }
    // The only verdict words are the Member's own choices, none picked yet.
    expect(within(card).queryAllByRole("radio", { checked: true })).toEqual([]);
    expect(within(card).getAllByRole("radio")).toHaveLength(4 + 4 + 2);
  });

  it("asks the overall question as written and one fieldset per criterion", () => {
    renderCard(ready());
    const card = articleFor("Sample Person 1");

    expect(
      within(card).getByRole("group", {
        name: "Would you approve this profile for the Role?",
      }),
    ).toBeVisible();
    for (const criterion of [
      "has worked on payments infrastructure",
      "Seems ambitious",
    ]) {
      const group = within(card).getByRole("group", { name: criterion });
      expect(
        within(group)
          .getAllByRole("radio")
          .map((radio) => radio.closest("label")?.textContent),
      ).toEqual([
        verdicts.met,
        verdicts.partly,
        verdicts.not,
        verdicts.notEnoughEvidence,
      ]);
    }
  });

  it("keeps Save disabled until every criterion and the overall answer are picked, and says why", () => {
    renderCard(ready());
    const card = articleFor("Sample Person 1");
    const save = within(card).getByRole("button", { name: copy.submit });

    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(copy.pickAllFirst);
    pick(card, "has worked on payments infrastructure", verdicts.met);
    pick(card, "Seems ambitious", verdicts.partly);
    expect(save).toBeDisabled();
    pick(card, copy.overall.legend, copy.overall.no);
    expect(save).toBeEnabled();
    expect(within(card).queryByText(copy.pickAllFirst)).toBeNull();
  });

  it("uses native radios, so the arrow keys and Tab need no pointer", () => {
    renderCard(ready());
    const card = articleFor("Sample Person 1");
    const radios = within(card).getAllByRole("radio");

    for (const radio of radios) {
      expect(radio.tagName).toBe("INPUT");
      expect(radio).toHaveAttribute("type", "radio");
      expect(radio).not.toHaveAttribute("tabindex");
    }
    const names = new Set(radios.map((radio) => radio.getAttribute("name")));
    expect(names.size).toBe(3);
    // A second card never shares a group with the first.
    const other = within(articleFor("Sample Person 2")).getAllByRole("radio");
    for (const radio of other) {
      expect(names.has(radio.getAttribute("name"))).toBe(false);
    }
  });

  it("submits the picked answers with the sample, then confirms in place", async () => {
    mocks.label.mockResolvedValue({
      labelCount: 3,
      sampleId: sample(1).sampleId,
      status: "success",
    });
    renderCard(ready());
    const card = articleFor("Sample Person 1");
    answerAll(card);
    fireEvent.change(
      within(card).getByRole("textbox", { name: copy.note.label }),
      {
        target: { value: "  Strong fit.  " },
      },
    );
    expect(within(card).getByText("15 of 2,000 characters")).toBeVisible();

    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: copy.submit }));
    });

    expect(mocks.label).toHaveBeenCalledOnce();
    const posted = mocks.label.mock.calls[0]?.[1] as FormData;
    expect(Object.fromEntries(posted.entries())).toEqual({
      criterionVerdicts: JSON.stringify([
        { strategyCriterionId: criterionOne, verdict: "met" },
        { strategyCriterionId: criterionTwo, verdict: "not_enough_evidence" },
      ]),
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      note: "  Strong fit.  ",
      overallWouldApprove: "true",
      roleId,
      sampleId: sample(1).sampleId,
      strategyVersionId: sample(1).strategyVersionId,
    });
    expect(within(card).getByRole("status")).toHaveTextContent(copy.labelled);
    expect(within(card).queryByRole("radio")).toBeNull();
    // The count moves without waiting for a reload.
    expect(
      screen.getByText("1 left to label · 1 labelled by you"),
    ).toBeVisible();
    // The other sample is untouched.
    expect(
      within(articleFor("Sample Person 2")).getByRole("button", {
        name: copy.submit,
      }),
    ).toBeDisabled();
  });

  it("says every sample is labelled once the last one is saved", async () => {
    mocks.label.mockResolvedValue({
      labelCount: 3,
      sampleId: sample(1).sampleId,
      status: "success",
    });
    renderCard(ready({ samples: [sample(1)] }));
    answerAll(articleFor("Sample Person 1"), false);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: copy.submit }));
    });
    expect(mocks.label.mock.calls[0]?.[1].get("overallWouldApprove")).toBe(
      "false",
    );
    expect(
      screen.getByText(copy.empty.allLabelled.title, { selector: "p" }),
    ).toBeVisible();
  });

  it("reuses the request key after an unavailable save and renews it after any other refusal", async () => {
    mocks.label
      .mockResolvedValueOnce({ code: "unavailable", status: "error" })
      .mockResolvedValueOnce({ code: "conflict", status: "error" })
      .mockResolvedValueOnce({ code: "conflict", status: "error" });
    renderCard(ready({ samples: [sample(1)] }));
    const card = articleFor("Sample Person 1");
    answerAll(card);
    const save = () => within(card).getByRole("button", { name: copy.submit });

    await act(async () => {
      fireEvent.click(save());
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      copy.errors.unavailable,
    );
    await act(async () => {
      fireEvent.click(save());
    });
    await act(async () => {
      fireEvent.click(save());
    });

    const keys = mocks.label.mock.calls.map((call) =>
      (call[1] as FormData).get("idempotencyKey"),
    );
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it.each([
    ["suppressed", copy.errors.suppressed],
    ["expired", copy.errors.expired],
    ["already_labelled", copy.errors.alreadyLabelled],
    ["criteria_changed", copy.errors.criteriaChanged],
    ["not_labellable", copy.errors.notLabellable],
  ])(
    "stops the form after a %s refusal, because retrying cannot store a label",
    async (code, message) => {
      mocks.label.mockResolvedValue({ code, status: "error" });
      renderCard(ready({ samples: [sample(1)] }));
      const card = articleFor("Sample Person 1");
      answerAll(card);
      await act(async () => {
        fireEvent.click(
          within(card).getByRole("button", { name: copy.submit }),
        );
      });
      expect(await within(card).findByRole("alert")).toHaveTextContent(message);
      expect(
        within(card).getByRole("button", { name: copy.submit }),
      ).toBeDisabled();
    },
  );

  it("draws a rejected call as unavailable, never as success", async () => {
    mocks.label.mockRejectedValue(new Error("down"));
    renderCard(ready({ samples: [sample(1)] }));
    const card = articleFor("Sample Person 1");
    answerAll(card);
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: copy.submit }));
    });
    expect(await within(card).findByRole("alert")).toHaveTextContent(
      copy.errors.unavailable,
    );
    expect(within(card).queryByRole("status")).toBeNull();
  });

  it("asks only the overall question for a version with no judgement criteria", () => {
    renderCard(ready({ samples: [sample(1, { criteria: [] })] }));
    const card = articleFor("Sample Person 1");

    expect(within(card).getAllByRole("radio")).toHaveLength(2);
    expect(within(card).queryByText(copy.criteria.title)).toBeNull();
    pick(card, copy.overall.legend, copy.overall.yes);
    expect(
      within(card).getByRole("button", { name: copy.submit }),
    ).toBeEnabled();
  });

  it("shows a sample whose profile cannot be read without a way to label it", () => {
    renderCard(ready({ samples: [sample(1, { profile: null })] }));
    const card = articleFor("Sample Person 1");

    expect(
      within(card).getByText("Profile details aren't available right now"),
    ).toBeVisible();
    expect(within(card).getByText(copy.cannotLabel)).toBeVisible();
    expect(within(card).queryByRole("radio")).toBeNull();
    expect(
      within(card).queryByRole("button", { name: copy.submit }),
    ).toBeNull();
  });

  it("labels a sample read from a version 5 profile, which has no headline or photo", async () => {
    mocks.label.mockResolvedValue({
      labelCount: 3,
      sampleId: sample(1).sampleId,
      status: "success",
    });
    const v5Profile: CandidateReviewProfile = {
      ...profile,
      fullName: "Synthetic Exa Person",
      headline: null,
      photoUrl: null,
      schools: [
        {
          degree: null,
          degreeTruncated: null,
          description: null,
          descriptionTruncated: null,
          endDate: { precision: "year", value: "2018" },
          location: null,
          locationTruncated: null,
          name: "Synthetic University",
          startDate: { precision: "year", value: "2014" },
        },
      ],
    };
    renderCard(
      ready({
        samples: [
          sample(1, {
            fullName: "Synthetic Exa Person",
            headline: null,
            profile: v5Profile,
          }),
        ],
      }),
    );
    const card = articleFor("Synthetic Exa Person");
    expect(within(card).getByText(/Synthetic University/u)).toBeVisible();
    expect(within(card).queryByRole("img")).toBeNull();

    answerAll(card);
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: copy.submit }));
    });
    expect(mocks.label).toHaveBeenCalledOnce();
    expect(within(card).getByRole("status")).toHaveTextContent(copy.labelled);
  });

  describe("empty and unavailable states", () => {
    it("says there are no samples yet", () => {
      renderCard(ready({ samples: [] }));
      expect(screen.getByText(copy.empty.noSamples.title)).toBeVisible();
      expect(screen.queryByRole("article")).toBeNull();
    });

    it("says every sample is labelled", () => {
      renderCard(
        ready({
          labelledByYouCount: 3,
          remainingCount: 0,
          sampleCount: 3,
          samples: [],
        }),
      );
      expect(screen.getByText(copy.empty.allLabelled.title)).toBeVisible();
    });

    it("shows redacted samples as an empty state, not an error", () => {
      renderCard(
        ready({
          expiredCount: 2,
          remainingCount: 0,
          sampleCount: 2,
          samples: [],
        }),
      );
      expect(screen.getByText(copy.empty.unavailable.title)).toBeVisible();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it.each([
      [{ roleActive: false }, copy.notLabellable.roleInactive],
      [{ roleBrainApproved: false }, copy.notLabellable.brainNotApproved],
    ])(
      "withholds the pickers when the Role cannot be labelled %#",
      (flags, message) => {
        renderCard(
          ready({ ...flags, labellable: false, samples: [], sampleCount: 4 }),
        );
        expect(screen.getByRole("alert")).toHaveTextContent(message);
        expect(screen.queryByRole("radio")).toBeNull();
      },
    );

    it("draws a failed read as unavailable, never as an empty queue", () => {
      renderCard({ status: "unavailable" });
      expect(screen.getByRole("alert")).toHaveTextContent(copy.loadError.title);
      expect(screen.queryByText(copy.empty.noSamples.title)).toBeNull();
    });

    it("renders nothing for a Role or run the tab does not show", () => {
      const { container } = renderCard({ status: "hidden" });
      expect(container).toBeEmptyDOMElement();
    });
  });
});
