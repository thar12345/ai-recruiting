import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-cap-actions",
  () => ({ setAutonomousSourcingMonthlyCapAction: vi.fn() }),
);

import englishMessages from "../../../../messages/en.json";
import {
  activityRoleId,
  applicationActivityView,
  emptyScreenActivityView,
  screenActivityView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-activity-test-fixtures";
import type { AutonomousSourcingActivityState } from "@/features/autonomous-sourcing/autonomous-sourcing-activity-state";
import { toAutonomousSourcingActivityView } from "@/features/autonomous-sourcing/autonomous-sourcing-activity-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingActivityScreen } from "./autonomous-sourcing-activity-screen";

const copy = englishMessages.Product.AutonomousSourcing.role.activity;
const ready = (
  view = screenActivityView,
): Exclude<AutonomousSourcingActivityState, { status: "not_found" }> => ({
  status: "ready",
  view,
});

function show(
  state: Exclude<
    AutonomousSourcingActivityState,
    { status: "not_found" }
  > = ready(),
) {
  return renderWithIntl(<AutonomousSourcingActivityScreen state={state} />);
}

describe("AutonomousSourcingActivityScreen", () => {
  it("shows this month's spend, what is held, what is left and the cap", () => {
    show();

    const month = screen.getByRole("region", { name: copy.month.heading });
    expect(
      within(month).getByText("$0.211 known + 13 unknown costs"),
    ).toBeInTheDocument();
    expect(
      within(month).getByText("Counted as $0.499 against the cap"),
    ).toBeInTheDocument();
    expect(within(month).getByText("$0.064")).toBeInTheDocument();
    expect(within(month).getByText("$499.437")).toBeInTheDocument();
    expect(within(month).getByText("$500.00")).toBeInTheDocument();
    expect(within(month).getByText(copy.month.capDefault)).toBeInTheDocument();
    expect(
      within(month).getByText(
        "November 1, 2026 to December 1, 2026 (UTC). Spend starts again on the first of the next month.",
      ),
    ).toBeInTheDocument();
  });

  it("breaks the month into its four sources", () => {
    show();

    const breakdown = screen.getByRole("region", {
      name: copy.month.breakdownLabel,
    });
    const rows = within(breakdown).getAllByRole("row").slice(1);
    expect(
      rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent),
    ).toEqual([
      copy.month.sources.cycles,
      copy.month.sources.target_list_builds,
      copy.month.sources.company_checks,
      copy.month.sources.learning_runs,
    ]);
    expect(
      within(rows[0]!).getByText("$0.13 known + 9 unknown costs"),
    ).toBeInTheDocument();
    expect(
      within(rows[0]!).getByText("Counted as $0.324 against the cap"),
    ).toBeInTheDocument();
  });

  it("never draws an unknown cost as zero", () => {
    show();
    const month = screen.getByRole("region", { name: copy.month.heading });
    expect(within(month).queryByText("$0.00")).not.toBeInTheDocument();
    const table = within(
      screen.getByRole("region", { name: copy.cycles.label }),
    ).getByRole("table");
    const [withUnknown, withNothing] = within(table)
      .getAllByRole("row")
      .slice(1);
    expect(within(withUnknown!).queryByText("$0.00")).not.toBeInTheDocument();
    // A cycle that spent nothing, with no unknown cost, is honestly zero.
    expect(within(withNothing!).getAllByText("$0.00")).toHaveLength(3);
  });

  it("lists each cycle newest first with its counts, its cost and the cost of an approval", () => {
    show();

    const table = within(
      screen.getByRole("region", { name: copy.cycles.label }),
    ).getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    const [first, second] = rows;
    expect(within(first!).getByText("Cycle 2")).toBeInTheDocument();
    expect(
      within(first!).getByText(copy.cycles.statuses.reviewing),
    ).toBeInTheDocument();
    expect(
      within(first!).getByText(copy.cycles.triggers.threshold, {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(
      within(first!).getByText(
        "7 companies planned, 4 searches, 60 profiles found",
      ),
    ).toBeInTheDocument();
    expect(within(first!).getByText("23 judged")).toBeInTheDocument();
    expect(
      within(first!).getByText("23 shown to Members (20 queued, 3 samples)"),
    ).toBeInTheDocument();
    expect(
      within(first!).getByText("14 waiting, 3 approved, 6 rejected"),
    ).toBeInTheDocument();
    expect(
      within(first!).getByText("$0.025 known + 5 unknown costs"),
    ).toBeInTheDocument();
    expect(
      within(first!).getByText("$0.105 known + 4 unknown costs"),
    ).toBeInTheDocument();
    expect(
      within(first!).getByText("About $0.108, because some costs are unknown"),
    ).toBeInTheDocument();
    expect(
      within(first!).getByText("3 calls in progress, not counted yet"),
    ).toBeInTheDocument();
    expect(within(second!).getByText("Cycle 1")).toBeInTheDocument();
    expect(
      within(second!).getByText(copy.cycles.perApprovedNone),
    ).toBeInTheDocument();
    expect(
      within(second!).getByText(
        englishMessages.Product.AutonomousSourcing.role.cycle.stopped
          .monthly_cap_reached,
      ),
    ).toBeInTheDocument();
    expect(
      within(second!).queryByText(/calls? in progress/u),
    ).not.toBeInTheDocument();
  });

  it("repeats every cycle as a card for a narrow screen", () => {
    show();
    const list = screen.getByRole("list", { name: copy.cycles.label });
    const cards = within(list).getAllByRole("listitem");
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText("Cycle 2")).toBeInTheDocument();
    expect(
      within(cards[0]!).getByText(
        "About $0.108, because some costs are unknown",
      ),
    ).toBeInTheDocument();
  });

  it("lists spend outside cycles with the kind of each row and what each cost", () => {
    show();

    const table = within(
      screen.getByRole("region", { name: copy.other.label }),
    ).getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(
      rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent),
    ).toEqual([
      `${copy.other.kinds.target_list_build}${copy.other.statuses.completed}`,
      `${copy.other.kinds.company_check}${copy.other.statuses.resolved}`,
      `${copy.other.kinds.learning_run}${copy.other.statuses.failed}`,
    ]);
    expect(
      within(rows[0]!).getByText("$0.007 known + 1 unknown cost"),
    ).toBeInTheDocument();
    expect(
      within(rows[1]!).getByText(copy.other.notApplicable),
    ).toBeInTheDocument();
    expect(
      within(rows[2]!).getByText(copy.other.notApplicable),
    ).toBeInTheDocument();
  });

  it("totals each kind of spend outside cycles", () => {
    show();
    const section = screen.getByRole("region", { name: copy.other.heading });
    for (const label of [
      copy.month.sources.target_list_builds,
      copy.month.sources.company_checks,
      copy.month.sources.learning_runs,
    ]) {
      expect(within(section).getByText(label)).toBeInTheDocument();
    }
    expect(
      within(section).queryByText(copy.month.sources.cycles),
    ).not.toBeInTheDocument();
  });

  it("shows the empty state and a month of nothing for a Role with no cycles", () => {
    show(ready(emptyScreenActivityView));

    expect(screen.getByText(copy.cycles.empty.title)).toBeInTheDocument();
    expect(screen.getByText(copy.cycles.empty.description)).toBeInTheDocument();
    expect(screen.getByText(copy.other.empty)).toBeInTheDocument();
    expect(
      screen.queryByRole("table", { name: copy.cycles.label }),
    ).not.toBeInTheDocument();
    const month = screen.getByRole("region", { name: copy.month.heading });
    expect(within(month).getAllByText("$0.00").length).toBeGreaterThan(0);
  });

  it("says the read is unavailable and draws no table, no cap and no number", () => {
    show({ status: "unavailable" });

    expect(screen.getByText(copy.unavailable.title)).toBeInTheDocument();
    expect(screen.getByText(copy.unavailable.description)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByText(copy.cycles.empty.title)).not.toBeInTheDocument();
  });

  it("explains a pause by the cap and names the day the month resets", () => {
    show(
      ready(
        toAutonomousSourcingActivityView(activityRoleId, {
          ...applicationActivityView,
          month: { ...applicationActivityView.month, capReached: true },
          settings: {
            ...applicationActivityView.settings,
            pauseReason: "monthly_cap_reached",
          },
        }),
      ),
    );
    expect(
      screen.getByText(
        "This Role is paused because this month's spend is above its cap. It starts again on December 1, 2026 (UTC), or when you raise the cap.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(copy.month.capReached)).not.toBeInTheDocument();
  });

  it("says a cap that is reached pauses the Role when its work ends, before any pause is stored", () => {
    show(
      ready(
        toAutonomousSourcingActivityView(activityRoleId, {
          ...applicationActivityView,
          month: { ...applicationActivityView.month, capReached: true },
        }),
      ),
    );
    expect(screen.getByText(copy.month.capReached)).toBeInTheDocument();
  });

  it("says nothing about the cap when it is not reached and the Role is not paused", () => {
    show();
    expect(screen.queryByText(copy.month.capReached)).not.toBeInTheDocument();
    expect(screen.queryByText(/is paused because/u)).not.toBeInTheDocument();
  });

  it("says when a list was cut", () => {
    show(
      ready({
        ...screenActivityView,
        cyclesTruncated: true,
        otherTruncated: true,
      }),
    );
    expect(
      screen.getByText("Showing the newest 2 cycles."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Showing the newest 3 rows of this month."),
    ).toBeInTheDocument();
  });

  it("shows the Role's own cap and offers the cap form with its fields", () => {
    show(
      ready({
        ...screenActivityView,
        cap: {
          ...screenActivityView.cap,
          effectiveCapUsd: 50,
          monthlyCapUsd: 50,
        },
      }),
    );
    expect(screen.getByText(copy.month.capOwn)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: copy.cap.label })).toHaveValue(
      "50",
    );
    expect(screen.getByRole("button", { name: copy.cap.save })).toBeEnabled();
  });

  it("has one Run next cycle now button elsewhere and none here", () => {
    show();
    expect(
      screen.queryByRole("button", { name: /cycle/iu }),
    ).not.toBeInTheDocument();
  });

  it("keeps a heading order that starts below the Role's title", () => {
    show();
    expect(
      screen
        .getAllByRole("heading")
        .map((heading) => [heading.tagName, heading.textContent]),
    ).toEqual([
      ["H2", copy.title],
      ["H3", copy.month.heading],
      ["H3", copy.cap.heading],
      ["H3", copy.cycles.heading],
      ["H3", copy.other.heading],
    ]);
  });
});
