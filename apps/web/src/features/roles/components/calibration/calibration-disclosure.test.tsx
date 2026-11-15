import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ label: vi.fn() }));
vi.mock("@/features/roles/sourcing-calibration-actions", () => ({
  labelSourcingSampleAction: mocks.label,
}));
vi.mock("@/features/roles/components/sourcing/sourcing-status-poller", () => ({
  useSourcingPollHold: () => undefined,
}));

import type { CandidateReviewProfile } from "@provena/application";
import englishMessages from "../../../../../messages/en.json";
import type { SourcingCalibrationData } from "@/features/roles/sourcing-calibration-data";
import type { SourcingCalibrationView } from "@/features/roles/sourcing-calibration-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { CalibrationDisclosure } from "./calibration-disclosure";
import { CalibrationLabelsProvider } from "./calibration-labels";

const copy = englishMessages.Product.Role.sourcing.calibration;
const verdicts = englishMessages.Product.Role.sourcing.results.why.verdict;
const roleId = "11111111-1111-4111-8111-111111111111";
const criterion = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";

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
  currentEmployment: [],
  currentTitle: "Senior Engineer",
  fullName: "River Bista",
  headline: null,
  linkedinUrl: null,
  location: null,
  pastEmployment: [],
  photoUrl: null,
  richerDetailsSaved: true,
  schools: [],
};

function sample(index: number) {
  return {
    criteria: [{ strategyCriterionId: criterion, text: "Seems ambitious" }],
    fullName: `Sample Person ${index}`,
    headline: null,
    linkedinUrl: null,
    profile,
    runNumber: 3,
    sampleId: `55555555-5555-4555-8555-55555555555${index}`,
    strategyVersionId: "66666666-6666-4666-8666-666666666666",
  };
}

function ready(
  overrides: Partial<SourcingCalibrationView> = {},
): SourcingCalibrationData {
  const samples = overrides.samples ?? [sample(1), sample(2), sample(3)];
  return {
    asOfUtc: "2026-10-31",
    status: "ready",
    view: {
      expiredCount: 0,
      labellable: true,
      labelledByYouCount: 0,
      remainingCount: samples.length,
      roleActive: true,
      roleBrainApproved: true,
      sampleCount: samples.length,
      samples,
      ...overrides,
    },
  };
}

/** Both rows are in the page and CSS shows one: the first opens in place, the
 * second opens a sheet. */
function triggers(name: string | RegExp) {
  const [inline, sheet] = screen.getAllByRole("button", { name });
  return { inline: inline!, sheet: sheet! };
}

describe("CalibrationDisclosure", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("is a closed row headed with the count to label, and shows no sample", () => {
    renderWithIntl(
      <CalibrationLabelsProvider>
        <CalibrationDisclosure data={ready()} roleId={roleId} />
      </CalibrationLabelsProvider>,
    );

    const { inline, sheet } = triggers("Calibration (3 to label)");
    expect(inline).toHaveAttribute("aria-expanded", "false");
    expect(sheet).not.toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: copy.title })).toBeVisible();
    expect(screen.queryByText(copy.description)).toBeNull();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("opens in place with the card, one sample per row, and closes again", () => {
    renderWithIntl(
      <CalibrationLabelsProvider>
        <CalibrationDisclosure data={ready()} roleId={roleId} />
      </CalibrationLabelsProvider>,
    );
    const { inline } = triggers("Calibration (3 to label)");

    fireEvent.click(inline);

    expect(inline).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(copy.description)).toBeVisible();
    expect(
      within(screen.getByRole("list", { name: copy.list })).getAllByRole(
        "article",
      ),
    ).toHaveLength(3);

    fireEvent.click(inline);
    expect(inline).toHaveAttribute("aria-expanded", "false");
  });

  it.each([
    [
      "labelling is paused",
      ready({ labellable: false, roleActive: false, samples: [] }),
    ],
    ["the read failed", { status: "unavailable" } as const],
  ])("states no count while %s", (_name, data) => {
    renderWithIntl(<CalibrationDisclosure data={data} roleId={roleId} />);
    expect(triggers("Calibration").inline).toHaveTextContent(/^Calibration$/u);
  });

  it("says why labelling is paused, in terms of approving a proposal", () => {
    renderWithIntl(
      <CalibrationDisclosure
        data={ready({ labellable: false, roleActive: false, samples: [] })}
        roleId={roleId}
      />,
    );
    fireEvent.click(triggers("Calibration").inline);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Approving a persona's proposal activates it and starts labelling.",
    );
    expect(screen.queryByText(/Activate the Role/u)).toBeNull();
  });

  it("says nothing for a Role the tab does not show", () => {
    const { container } = renderWithIntl(
      <CalibrationDisclosure data={{ status: "hidden" }} roleId={roleId} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("opens a sheet below lg, names it, and returns focus to its row on Escape", async () => {
    renderWithIntl(
      <CalibrationLabelsProvider>
        <CalibrationDisclosure data={ready()} roleId={roleId} />
      </CalibrationLabelsProvider>,
    );
    const { sheet } = triggers("Calibration (3 to label)");

    fireEvent.click(sheet);

    const dialog = await screen.findByRole("dialog", {
      name: copy.disclosure.sheetTitle,
    });
    expect(within(dialog).getAllByRole("article")).toHaveLength(3);
    expect(
      within(dialog).getByRole("button", { name: copy.disclosure.close }),
    ).toBeVisible();

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(sheet).toHaveFocus());
  });

  it("counts a label down in the row and keeps it confirmed after the card closes", async () => {
    mocks.label.mockResolvedValue({
      labelCount: 2,
      sampleId: sample(1).sampleId,
      status: "success",
    });
    renderWithIntl(
      <CalibrationLabelsProvider>
        <CalibrationDisclosure data={ready()} roleId={roleId} />
      </CalibrationLabelsProvider>,
    );
    const { inline } = triggers("Calibration (3 to label)");
    fireEvent.click(inline);

    const card = screen.getByRole("article", { name: "Sample Person 1" });
    fireEvent.click(
      within(
        within(card).getByRole("group", { name: "Seems ambitious" }),
      ).getByRole("radio", { name: verdicts.met }),
    );
    fireEvent.click(
      within(
        within(card).getByRole("group", { name: copy.overall.legend }),
      ).getByRole("radio", { name: copy.overall.yes }),
    );
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: copy.submit }));
    });

    expect(triggers("Calibration (2 to label)").inline).toBe(inline);

    fireEvent.click(inline);
    fireEvent.click(inline);

    const again = screen.getByRole("article", { name: "Sample Person 1" });
    expect(within(again).getByRole("status")).toHaveTextContent(copy.labelled);
    expect(within(again).queryByRole("radio")).toBeNull();
    expect(mocks.label).toHaveBeenCalledOnce();
  });

  describe("what the row counts across refreshes and remounts", () => {
    async function labelCard(name: string) {
      const card = screen.getByRole("article", { name });
      fireEvent.click(
        within(
          within(card).getByRole("group", { name: "Seems ambitious" }),
        ).getByRole("radio", { name: verdicts.met }),
      );
      fireEvent.click(
        within(
          within(card).getByRole("group", { name: copy.overall.legend }),
        ).getByRole("radio", { name: copy.overall.yes }),
      );
      await act(async () => {
        fireEvent.click(
          within(card).getByRole("button", { name: copy.submit }),
        );
      });
    }

    /** A page that can be refreshed to newer data and whose row can be
     * unmounted, as the phone drawer's list is, with the labels held above. */
    function Page({
      next,
      first,
    }: Readonly<{
      first: SourcingCalibrationData;
      next: SourcingCalibrationData;
    }>) {
      const [data, setData] = useState(first);
      const [shown, setShown] = useState(true);
      return (
        <CalibrationLabelsProvider>
          <button onClick={() => setData(next)} type="button">
            refresh
          </button>
          <button onClick={() => setShown((value) => !value)} type="button">
            toggle
          </button>
          {shown ? <CalibrationDisclosure data={data} roleId={roleId} /> : null}
        </CalibrationLabelsProvider>
      );
    }

    beforeEach(() => {
      mocks.label.mockResolvedValue({
        labelCount: 2,
        sampleId: sample(1).sampleId,
        status: "success",
      });
    });

    it("counts a label once after the page refreshes with the door's own count", async () => {
      // The refreshed read already leaves the labelled sample out and says two
      // remain; subtracting the Member's label again would say one.
      renderWithIntl(
        <Page
          first={ready()}
          next={ready({
            labelledByYouCount: 1,
            remainingCount: 2,
            samples: [sample(2), sample(3)],
          })}
        />,
      );
      fireEvent.click(triggers("Calibration (3 to label)").inline);
      await labelCard("Sample Person 1");
      expect(triggers("Calibration (2 to label)").inline).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: "refresh" }));

      expect(triggers("Calibration (2 to label)").inline).toBeDefined();
      expect(screen.queryByText("Calibration (1 to label)")).toBeNull();
      expect(
        screen.getByText("2 left to label · 1 labelled by you"),
      ).toBeVisible();
    });

    it("never says every sample is labelled while one is still open", async () => {
      renderWithIntl(
        <Page
          first={ready({ samples: [sample(1), sample(2)] })}
          next={ready()}
        />,
      );
      fireEvent.click(triggers("Calibration (2 to label)").inline);

      await labelCard("Sample Person 1");

      expect(screen.queryByText(copy.empty.allLabelled.title)).toBeNull();
      expect(triggers("Calibration (1 to label)").inline).toBeDefined();

      await labelCard("Sample Person 2");

      expect(
        screen.getByText(copy.empty.allLabelled.title, { selector: "p" }),
      ).toBeVisible();
    });

    it("keeps a labelled sample confirmed when the row is unmounted and mounted again", async () => {
      renderWithIntl(<Page first={ready()} next={ready()} />);
      fireEvent.click(triggers("Calibration (3 to label)").inline);
      await labelCard("Sample Person 1");

      fireEvent.click(screen.getByRole("button", { name: "toggle" }));
      expect(screen.queryByRole("region", { name: copy.title })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "toggle" }));

      expect(triggers("Calibration (2 to label)").inline).toBeDefined();
      fireEvent.click(triggers("Calibration (2 to label)").inline);
      const again = screen.getByRole("article", { name: "Sample Person 1" });
      expect(within(again).getByRole("status")).toHaveTextContent(
        copy.labelled,
      );
      expect(within(again).queryByRole("radio")).toBeNull();
      expect(mocks.label).toHaveBeenCalledOnce();
    });
  });
});
