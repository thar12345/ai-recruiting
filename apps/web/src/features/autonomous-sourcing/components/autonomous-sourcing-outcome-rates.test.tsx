import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import type { AutonomousSourcingOutcomeState } from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-state";
import {
  screenOutcomeEmptyView,
  screenOutcomeRoleView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-outcome-metrics-test-fixtures";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingOutcomeRates } from "./autonomous-sourcing-outcome-rates";

const outcomes = englishMessages.Product.AutonomousSourcing.metrics.outcomes;

function show(
  state: AutonomousSourcingOutcomeState = {
    roleTitles: "not_needed",
    status: "ready",
    view: screenOutcomeRoleView,
  },
) {
  return renderWithIntl(
    <AutonomousSourcingOutcomeRates
      level={3}
      state={state}
      windowLabel="90 days"
    />,
  );
}
const rows = () =>
  within(
    within(screen.getByRole("region", { name: outcomes.heading })).getByRole(
      "table",
    ),
  )
    .getAllByRole("row")
    .slice(1);

describe("AutonomousSourcingOutcomeRates", () => {
  it("shows what became of the approved candidates of each origin, with rates only from ten", () => {
    show();

    expect(
      screen.getByRole("heading", { level: 3, name: outcomes.heading }),
    ).toBeVisible();
    const [sourcing, autonomous] = rows();
    expect(
      within(sourcing!).getByText("Chat-driven or imported"),
    ).toBeVisible();
    expect(within(sourcing!).getByText("12")).toBeVisible();
    expect(
      within(sourcing!).getByText("10 of 12 approved (83%)"),
    ).toBeVisible();
    expect(
      within(sourcing!).getByText("7 of 10 contacted (70%)"),
    ).toBeVisible();
    expect(
      within(sourcing!).getByText("3 of 10 contacted (30%)"),
    ).toBeVisible();
    expect(within(autonomous!).getByText("Autonomously sourced")).toBeVisible();
    // Each cell is one statement, and below ten the number a rate needs is under it.
    expect(within(autonomous!).getByText("1 of 2 approved")).toBeVisible();
    expect(within(autonomous!).getAllByText("1 of 1 contacted")).toHaveLength(
      2,
    );
    expect(
      within(autonomous!).getAllByText("A rate needs at least 10."),
    ).toHaveLength(3);
    expect(within(sourcing!).queryByText(/A rate needs/u)).toBeNull();
    expect(within(autonomous!).queryByText(/%/u)).toBeNull();
  });

  it("says who set the labels of the replies and of the interested", () => {
    show();

    const list = within(
      screen.getByRole("region", { name: outcomes.labels.heading }),
    );
    expect(
      list.getByText(
        "Replied: 2 labelled by the classifier, 4 labelled by a Member, 1 not labelled.",
      ),
    ).toBeVisible();
    expect(
      list.getByText(
        "Interested: 1 labelled by the classifier, 2 labelled by a Member.",
      ),
    ).toBeVisible();
    expect(
      list.getByText(
        "Replied: 1 labelled by the classifier, 0 labelled by a Member, 0 not labelled.",
      ),
    ).toBeVisible();
  });

  it("states how to read what came of approval", () => {
    show();

    const items = within(
      screen.getByRole("region", { name: outcomes.cautions.heading }),
    ).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      outcomes.cautions.labels,
      outcomes.cautions.newer,
      outcomes.cautions.email,
      "A rate needs at least 10 in its denominator. Below that the page shows only the counts.",
    ]);
  });

  it("draws no approved candidates as an empty state with the window", () => {
    show({
      roleTitles: "not_needed",
      status: "ready",
      view: screenOutcomeEmptyView,
    });

    expect(screen.getByText(outcomes.empty.title)).toBeVisible();
    expect(
      screen.getByText(
        "No candidate was approved and kept in this window (90 days), so there is nothing to follow. Choose a longer window to see earlier approvals.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("draws an unavailable read as an alert and no number", () => {
    show({ status: "unavailable" });

    expect(screen.getByRole("alert")).toHaveTextContent(
      outcomes.unavailable.title,
    );
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(/%/u)).toBeNull();
  });
});
