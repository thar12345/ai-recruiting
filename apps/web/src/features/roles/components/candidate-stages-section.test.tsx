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
import {
  CandidateStagesSection,
  CandidateStagesSkeleton,
} from "./candidate-stages-section";

const copy = englishMessages.Product.Role.candidates.progress;
const roleId = "11111111-1111-4111-8111-111111111111";

function row(
  index: number,
  fullName: string,
  currentState: "introduced" | "scheduled" | "interviewing" | "offer",
  nextState: "scheduled" | "interviewing" | "offer" | null,
) {
  return {
    candidacyId: `00000000-0000-4000-8000-00000000000${index}`,
    currentState,
    fullName,
    lockVersion: "2",
    nextState,
    stateSince: "2026-10-01T09:30:00.000Z",
  } as const;
}

describe("CandidateStagesSection", () => {
  it("lists each candidate with a stage word and the one next step", () => {
    renderWithIntl(
      <CandidateStagesSection
        data={{
          status: "ready",
          view: {
            rows: [
              row(1, "Ada Stage", "introduced", "scheduled"),
              row(2, "Bea Stage", "scheduled", "interviewing"),
              row(3, "Cy Stage", "interviewing", "offer"),
              row(4, "Di Stage", "offer", null),
            ],
          },
        }}
        roleId={roleId}
      />,
    );

    const region = screen.getByRole("region", { name: copy.title });
    expect(within(region).getByRole("table")).toBeVisible();
    for (const header of Object.values(copy.columns)) {
      expect(
        within(region).getByRole("columnheader", { name: header }),
      ).toBeVisible();
    }
    const rows = within(region).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(within(rows[0]!).getByText("Introduced")).toBeVisible();
    expect(within(rows[0]!).getByText("Oct 1, 2026, 09:30 AM")).toBeVisible();
    expect(
      within(rows[0]!).getByRole("button", {
        name: "Record Scheduled stage for Ada Stage",
      }),
    ).toBeVisible();
    expect(
      within(rows[1]!).getByRole("button", {
        name: "Record Interviewing stage for Bea Stage",
      }),
    ).toBeVisible();
    expect(
      within(rows[2]!).getByRole("button", {
        name: "Record Offer stage for Cy Stage",
      }),
    ).toBeVisible();
  });

  it("says the offer is the end of what is recorded, with no action", () => {
    renderWithIntl(
      <CandidateStagesSection
        data={{
          status: "ready",
          view: { rows: [row(4, "Di Stage", "offer", null)] },
        }}
        roleId={roleId}
      />,
    );

    const offerRow = screen.getAllByRole("row")[1]!;
    expect(within(offerRow).getByText("Offer")).toBeVisible();
    expect(within(offerRow).getByText(copy.terminal)).toBeVisible();
    expect(within(offerRow).queryByRole("button")).toBeNull();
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
