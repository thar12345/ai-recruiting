import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/roles/candidate-stage-actions", () => ({
  recordCandidateStageAction: vi.fn(),
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import type { CandidateStageRowView } from "@/features/roles/candidate-stages-view-model";
import {
  CandidateStagesSection,
  CandidateStagesSkeleton,
} from "./candidate-stages-section";

const copy = englishMessages.Product.Role.candidates.progress;
const roleId = "11111111-1111-4111-8111-111111111111";

type RowState = CandidateStageRowView["currentState"];

function row(
  index: number,
  fullName: string,
  currentState: RowState,
  nextStates: CandidateStageRowView["nextStates"],
  outcomeKey: CandidateStageRowView["outcomeKey"] = null,
) {
  return {
    candidacyId: `00000000-0000-4000-8000-00000000000${index}`,
    currentState,
    fullName,
    lockVersion: "2",
    nextStates,
    outcomeKey,
    stateSince: "2026-10-01T09:30:00.000Z",
  } as const;
}

describe("CandidateStagesSection", () => {
  it("lists each candidate with a stage word and what can be recorded next", () => {
    renderWithIntl(
      <CandidateStagesSection
        data={{
          status: "ready",
          view: {
            rows: [
              row(1, "Ada Stage", "introduced", [
                "scheduled",
                "rejected_by_client",
              ]),
              row(2, "Bea Stage", "scheduled", [
                "interviewing",
                "rejected_by_client",
              ]),
              row(3, "Cy Stage", "interviewing", [
                "offer",
                "rejected_by_client",
              ]),
              row(4, "Di Stage", "offer", [
                "hired",
                "offer_declined",
                "rejected_by_client",
              ]),
            ],
          },
        }}
        roleId={roleId}
      />,
    );

    const region = screen.getByRole("region", { name: copy.title });
    expect(within(region).getByRole("table")).toBeVisible();
    expect(
      within(region).getByRole("region", { name: copy.scrollRegionLabel }),
    ).toHaveAttribute("tabindex", "0");
    for (const header of Object.values(copy.columns)) {
      expect(
        within(region).getByRole("columnheader", { name: header }),
      ).toBeVisible();
    }
    const rows = within(region).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(within(rows[0]!).getByText("Introduced")).toBeVisible();
    expect(within(rows[0]!).getByText("Oct 1, 2026, 09:30 AM")).toBeVisible();
    const buttonNames = (index: number) =>
      within(rows[index]!)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"));
    expect(buttonNames(0)).toEqual([
      "Record Scheduled for Ada Stage",
      "Record Rejected by client for Ada Stage",
    ]);
    expect(buttonNames(1)).toEqual([
      "Record Interviewing for Bea Stage",
      "Record Rejected by client for Bea Stage",
    ]);
    expect(buttonNames(2)).toEqual([
      "Record Offer for Cy Stage",
      "Record Rejected by client for Cy Stage",
    ]);
    expect(buttonNames(3)).toEqual([
      "Record Hired for Di Stage",
      "Record Offer declined for Di Stage",
      "Record Rejected by client for Di Stage",
    ]);
    expect(
      within(rows[3]!)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual([
      "Record hired",
      "Record offer declined",
      "Record rejected by client",
    ]);
  });

  it.each([
    ["hired", "hired", "Hired", copy.outcome.hired],
    [
      "offer_declined",
      "offerDeclined",
      "Offer declined",
      copy.outcome.offerDeclined,
    ],
    [
      "rejected_by_client",
      "rejectedByClient",
      "Rejected by client",
      copy.outcome.rejectedByClient,
    ],
  ] as const)(
    "states that %s is final, with a caption and no action",
    (state, outcomeKey, stage, caption) => {
      renderWithIntl(
        <CandidateStagesSection
          data={{
            status: "ready",
            view: { rows: [row(4, "Di Stage", state, [], outcomeKey)] },
          }}
          roleId={roleId}
        />,
      );

      const outcomeRow = screen.getAllByRole("row")[1]!;
      expect(within(outcomeRow).getByText(stage)).toBeVisible();
      expect(within(outcomeRow).getByText(caption)).toBeVisible();
      expect(within(outcomeRow).queryByRole("button")).toBeNull();
    },
  );

  it("notes a booked meeting and a cancelled one beside the candidate", () => {
    const { container } = renderWithIntl(
      <CandidateStagesSection
        data={{
          status: "ready",
          view: {
            rows: [
              row(1, "Ada Stage", "scheduled", ["interviewing"]),
              row(2, "Bea Stage", "scheduled", ["interviewing"]),
              row(3, "Cy Stage", "introduced", ["scheduled"]),
            ],
          },
        }}
        roleId={roleId}
        bookings={{
          "00000000-0000-4000-8000-000000000001": {
            startAt: "2026-12-01T15:00:00.000Z",
            cancelled: false,
          },
          "00000000-0000-4000-8000-000000000002": {
            startAt: "2026-12-02T15:00:00.000Z",
            cancelled: true,
          },
        }}
      />,
    );
    expect(
      container.querySelectorAll("[data-calcom-meeting='booked']"),
    ).toHaveLength(1);
    expect(screen.getByText(/^Meeting Dec/)).toBeVisible();
    expect(screen.getByText(copy.meetingCancelled)).toBeVisible();
  });

  it("explains an empty Role", () => {
    renderWithIntl(
      <CandidateStagesSection
        data={{ status: "ready", view: { rows: [] } }}
        roleId={roleId}
      />,
    );

    expect(screen.getByText(copy.emptyTitle)).toBeVisible();
    expect(screen.getByText(copy.emptyDescription)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("does not draw an unavailable read as empty", () => {
    renderWithIntl(
      <CandidateStagesSection
        data={{ status: "unavailable" }}
        roleId={roleId}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(copy.unavailableTitle);
    expect(screen.queryByText(copy.emptyTitle)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("CandidateStagesSkeleton", () => {
  it("is a busy named region", () => {
    renderWithIntl(<CandidateStagesSkeleton />);

    expect(screen.getByRole("region", { name: copy.title })).toHaveAttribute(
      "aria-busy",
      "true",
    );
  });
});
