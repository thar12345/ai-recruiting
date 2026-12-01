import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import {
  applicationAcrossMetricsView,
  applicationEmptyMetricsView,
  applicationPolicySplitView,
  applicationPromptSplitView,
  applicationRoleMetricsView,
  metricsRoleId,
  metricsRoleThreeId,
  metricsRoleTitles,
  metricsRoleTwoId,
} from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-test-fixtures";
import type {
  AutonomousSourcingMetricsState,
  AutonomousSourcingMetricsView,
  AutonomousSourcingOutcomeState,
} from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-state";
import {
  screenOutcomeAcrossView,
  screenOutcomeEmptyView,
  screenOutcomeRoleView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-outcome-metrics-test-fixtures";
import { toAutonomousSourcingMetricsView } from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  AutonomousSourcingMetricsAcrossScreen,
  AutonomousSourcingMetricsScreen,
} from "./autonomous-sourcing-metrics-screen";

const copy = englishMessages.Product.AutonomousSourcing;
const metrics = copy.metrics;
const rolePath = `/beta/autonomous-sourcing/${metricsRoleId}/metrics`;
const acrossPath = "/beta/autonomous-sourcing/metrics";

type Shown = Exclude<AutonomousSourcingMetricsState, { status: "not_found" }>;

/** The outcome sections of a screen that is not about them: nothing approved, so they draw as empty. */
const noOutcome: AutonomousSourcingOutcomeState = {
  roleTitles: "not_needed",
  status: "ready",
  view: screenOutcomeEmptyView,
};
const ready = (
  view: AutonomousSourcingMetricsView,
  roleTitles: "ready" | "unavailable" | "not_needed" = "not_needed",
  outcome: AutonomousSourcingOutcomeState = noOutcome,
): Shown => ({ outcome, roleTitles, status: "ready", view });
const roleView = toAutonomousSourcingMetricsView(
  90,
  applicationRoleMetricsView,
  null,
);
const acrossView = toAutonomousSourcingMetricsView(
  90,
  applicationAcrossMetricsView,
  metricsRoleTitles,
);

function showRole(
  state: Shown = ready(roleView),
  window: 90 | 30 | "all" = 90,
) {
  return renderWithIntl(
    <AutonomousSourcingMetricsScreen
      choice={{ split: "none", window }}
      path={rolePath}
      state={state}
    />,
  );
}
function showAcross(state: Shown = ready(acrossView, "ready")) {
  return renderWithIntl(
    <AutonomousSourcingMetricsAcrossScreen
      choice={{ split: "none", window: 90 }}
      path={acrossPath}
      state={state}
    />,
  );
}
/** The tile of the stat row that carries a label. */
const tile = (label: string) =>
  screen.getByText(label).closest("div") as HTMLElement;
const table = (name: string) =>
  within(screen.getByRole("region", { name })).getByRole("table");
const bodyRows = (name: string) =>
  within(table(name)).getAllByRole("row").slice(1);

describe("AutonomousSourcingMetricsScreen", () => {
  it("shows the Role's review quality under its own title, with the group below it", () => {
    showRole();

    expect(
      screen.getByRole("heading", { level: 2, name: metrics.roleTitle }),
    ).toBeVisible();
    expect(screen.getByText(metrics.roleDescription)).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 3, name: metrics.groups.all }),
    ).toBeVisible();
    expect(
      screen
        .getAllByRole("heading", { level: 4 })
        .map((heading) => heading.textContent),
    ).toEqual([
      metrics.tables.cycles.heading,
      metrics.tables.verdict.heading,
      metrics.tables.company.heading,
      metrics.tables.signal.heading,
    ]);
  });

  it("shows the queue's rate with the two numbers behind it, and the sample's counts with no percentage", () => {
    showRole();

    const queue = tile(metrics.stats.queue);
    expect(within(queue).getByText("60%")).toBeVisible();
    expect(within(queue).getByText("12 of 20 approved")).toBeVisible();
    expect(within(queue).getByText("20 of 25 decided")).toBeVisible();
    expect(within(queue).getByText(metrics.stats.queueNote)).toBeVisible();

    const sample = tile(metrics.stats.sample);
    expect(within(sample).getByText(metrics.rate.tooFewHeadline)).toBeVisible();
    expect(within(sample).getByText("3 decided, 10 needed.")).toBeVisible();
    expect(within(sample).queryByText(/to show a rate/u)).toBeNull();
    expect(within(sample).getByText("3 of 5 decided")).toBeVisible();
    expect(within(sample).queryByText(/%/u)).toBeNull();
  });

  it("shows the median and the slowest tenth of the decision time, with what is left out", () => {
    showRole();

    const median = tile(metrics.stats.median);
    expect(within(median).getByText("4 s")).toBeVisible();
    expect(within(median).getByText("14 decisions timed")).toBeVisible();
    expect(within(median).getByText("2 decisions have no time")).toBeVisible();
    expect(within(median).getByText("1 at the one hour limit")).toBeVisible();
    const slowest = tile(metrics.stats.slowest);
    expect(within(slowest).getByText("60 min")).toBeVisible();
    expect(within(slowest).getByText(metrics.stats.slowestNote)).toBeVisible();
  });

  it("says too few decision times instead of a time below ten", () => {
    const view = toAutonomousSourcingMetricsView(
      90,
      {
        ...applicationRoleMetricsView,
        groups: [
          {
            ...applicationRoleMetricsView.groups[0]!,
            decisionTime: {
              clampedCount: 0,
              count: 9,
              medianMs: 4_000,
              missingCount: 0,
              p90Ms: 9_000,
            },
          },
        ],
      },
      null,
    );
    showRole(ready(view));

    const median = tile(metrics.stats.median);
    expect(within(median).getByText(metrics.stats.timeTooFew)).toBeVisible();
    expect(within(median).getByText("9 timed, 10 needed.")).toBeVisible();
    expect(within(median).getByText("9 decisions timed")).toBeVisible();
    expect(within(median).queryByText(/ s$/u)).toBeNull();
    expect(
      within(tile(metrics.stats.slowest)).getByText(metrics.stats.timeTooFew),
    ).toBeVisible();
  });

  it("lists one Role's cycles newest first with their status and rate", () => {
    showRole();

    const rows = bodyRows(`Approval by cycle, ${metrics.groups.all}`);
    expect(rows).toHaveLength(2);
    expect(
      within(table(`Approval by cycle, ${metrics.groups.all}`))
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([metrics.tables.cycles.column, metrics.tables.approval]);
    expect(within(rows[0]!).getByText("Cycle 3")).toBeVisible();
    expect(
      within(rows[0]!).getByText(copy.role.activity.cycles.statuses.completed),
    ).toBeVisible();
    expect(
      within(rows[0]!).getByText(
        "Too few decisions to show a rate: 8 decided, 10 needed.",
      ),
    ).toBeVisible();
    expect(within(rows[0]!).getByText("8 of 9 decided")).toBeVisible();
    expect(within(rows[1]!).getByText("Cycle 2")).toBeVisible();
    expect(
      within(rows[1]!).getByText(copy.role.activity.cycles.statuses.reviewing),
    ).toBeVisible();
    expect(within(rows[1]!).getByText("7 of 12 approved (58%)")).toBeVisible();
    expect(within(rows[1]!).queryByText(/Roles?$/u)).toBeNull();
  });

  it("shows a rate for the strong matches and the count alone for the maybes, under the existing verdict names", () => {
    showRole();

    const [strong, maybe] = bodyRows(
      `Approval by judge verdict, ${metrics.groups.all}`,
    );
    expect(
      within(strong!).getByText(copy.role.review.verdict.strong),
    ).toBeVisible();
    expect(within(strong!).getByText("9 of 12 approved (75%)")).toBeVisible();
    expect(
      within(maybe!).getByText(copy.role.review.verdict.maybe),
    ).toBeVisible();
    expect(
      within(maybe!).getByText(
        "Too few decisions to show a rate: 8 decided, 10 needed.",
      ),
    ).toBeVisible();
  });

  it("lists the four company groups under their existing names, with the note on when they are set", () => {
    showRole();

    const rows = bodyRows(`Approval by company group, ${metrics.groups.all}`);
    expect(
      rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent),
    ).toEqual([
      copy.role.companies.groups.mentioned,
      copy.role.companies.groups.member,
      copy.role.companies.groups.recommended,
      copy.role.companies.groups.market,
    ]);
    expect(within(rows[0]!).getByText("8 of 12 approved (67%)")).toBeVisible();
    expect(screen.getByText(metrics.tables.company.note)).toBeVisible();
  });

  it("lists the sixteen signal rows under the kind names, with no row for a team signal, and says why they do not add up", () => {
    showRole();

    const marketSignals = englishMessages.Product.MarketSignals;
    const rows = bodyRows(`Approval by market signal, ${metrics.groups.all}`);
    expect(
      rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent),
    ).toEqual([
      ...Object.entries(marketSignals.kinds)
        .filter(([kind]) => kind !== "function_shrinking")
        .map(([kind, name]) =>
          kind === "tender_offer"
            ? `${name}${marketSignals.coverage.tender_offer}`
            : name,
        ),
      metrics.signals.none,
      metrics.signals.untracked,
    ]);
    expect(within(rows[0]!).getByText("6 of 10 approved (60%)")).toBeVisible();
    expect(
      within(rows[15]!).getByText(
        "Too few decisions to show a rate: 6 decided, 10 needed.",
      ),
    ).toBeVisible();
    expect(within(rows[15]!).getByText("6 of 10 decided")).toBeVisible();
    expect(screen.getByText(metrics.tables.signal.note)).toBeVisible();
  });

  it("says a tender offer appears only when it is reported publicly, on its row alone", () => {
    showRole();

    const rows = bodyRows(`Approval by market signal, ${metrics.groups.all}`);
    const sentence =
      englishMessages.Product.MarketSignals.coverage.tender_offer;
    const withSentence = rows.filter((row) =>
      within(row).queryByText(sentence),
    );
    expect(withSentence).toHaveLength(1);
    expect(
      within(withSentence[0]!).getAllByRole("cell")[0]?.textContent,
    ).toContain(englishMessages.Product.MarketSignals.kinds.tender_offer);
  });

  it("states how to read the figures, and the Role-only and settings notes only where they apply", () => {
    showRole();

    expect(
      screen.getByRole("heading", { level: 3, name: metrics.cautions.heading }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "A rate needs at least 10 decisions. Below that the page shows only the counts.",
      ),
    ).toBeVisible();
    expect(screen.getByText(metrics.cautions.dwell)).toBeVisible();
    expect(screen.getByText(metrics.cautions.sample)).toBeVisible();
    expect(screen.queryByText(metrics.cautions.crossRole)).toBeNull();
    expect(screen.queryByText(metrics.cautions.policy)).toBeNull();
  });

  it("draws a judge prompt split that yields no group as empty, keeping the cautions", () => {
    showRole(ready({ ...roleView, groups: [], split: "judge_prompt" }));

    expect(screen.getByText(metrics.noGroups.title)).toBeVisible();
    expect(screen.getByText(metrics.noGroups.description)).toBeVisible();
    expect(screen.queryByText(metrics.empty.title)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("term")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 3, name: metrics.cautions.heading }),
    ).toBeVisible();
  });

  it("links the windows and splits with the current ones marked, and says when the figures are as of", () => {
    showRole(ready(roleView), 30);

    expect(
      screen.getByRole("link", { name: metrics.controls.windows[30] }),
    ).toHaveAttribute("aria-current", "true");
    expect(
      screen.getByRole("link", { name: metrics.controls.splits.policy }),
    ).toHaveAttribute("href", `${rolePath}?split=policy&window=30`);
    expect(screen.getByText(/^Figures as of Nov 20, 2026/u)).toBeVisible();
  });

  it("draws an unavailable read as an alert, with no table, no tile and no zero", () => {
    showRole({ outcome: noOutcome, status: "unavailable" });

    expect(screen.getByRole("alert")).toHaveTextContent(
      metrics.unavailable.title,
    );
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("term")).toBeNull();
    expect(screen.queryByText(/%/u)).toBeNull();
    // The window is the page's, so its controls and the time stay with the sections that remain.
    expect(
      screen.getByRole("link", { name: metrics.controls.windows[30] }),
    ).toBeVisible();
    expect(screen.getByText(/^Figures as of Nov 20, 2026/u)).toBeVisible();
  });

  it("draws a window with no cycle as empty, keeping the controls", () => {
    showRole(
      ready(
        toAutonomousSourcingMetricsView(30, applicationEmptyMetricsView, null),
      ),
      30,
    );

    expect(screen.getByText(metrics.empty.title)).toBeVisible();
    expect(
      screen.getByText(
        "This Role has no cycle in this window (30 days). Choose a longer window to see earlier cycles.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(
      screen.getByRole("link", { name: metrics.controls.windows.all }),
    ).toBeVisible();
  });

  it("draws one group for each judge prompt version, newest first, with its own tables", () => {
    showRole(
      ready(
        toAutonomousSourcingMetricsView(90, applicationPromptSplitView, null),
      ),
    );

    expect(
      screen
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent)
        .slice(0, 2),
    ).toEqual(["Judge prompt version 2", "Judge prompt version 1"]);
    const second = bodyRows("Approval by cycle, Judge prompt version 1");
    expect(within(second[0]!).getByText("Cycle 2")).toBeVisible();
    const first = bodyRows("Approval by cycle, Judge prompt version 2");
    expect(within(first[0]!).getByText("Cycle 3")).toBeVisible();
    // Every landmark has a name of its own, which a landmark scan checks.
    const labelled = screen
      .getAllByRole("region")
      .map(
        (region) =>
          region.getAttribute("aria-label") ??
          document.getElementById(region.getAttribute("aria-labelledby") ?? "")
            ?.textContent ??
          "",
      );
    expect(new Set(labelled).size).toBe(labelled.length);
    // Eleven landmarks of the review figures, and the cost and outcome sections beside them.
    expect(labelled).toHaveLength(13);
  });

  it("names a settings version and says what a version is", () => {
    showRole(
      ready(
        toAutonomousSourcingMetricsView(90, applicationPolicySplitView, null),
      ),
    );

    expect(
      screen.getByRole("heading", { level: 3, name: "Settings version 1" }),
    ).toBeVisible();
    expect(screen.getByText(metrics.cautions.policy)).toBeVisible();
  });

  it("says the list is cut when the cycles are truncated", () => {
    const view = toAutonomousSourcingMetricsView(
      90,
      applicationRoleMetricsView,
      null,
    );
    showRole(
      ready({
        ...view,
        groups: [{ ...view.groups[0]!, byCycleTruncated: true }],
      }),
    );

    expect(
      screen.getByText(
        "Showing 2 cycles. Choose a shorter window to see the rest.",
      ),
    ).toBeVisible();
  });
});

describe("AutonomousSourcingMetricsAcrossScreen", () => {
  it("has its own page title, a way back and groups under the page heading", () => {
    showAcross();

    expect(
      screen.getByRole("heading", { level: 1, name: metrics.title }),
    ).toBeVisible();
    expect(screen.getByText(metrics.description)).toBeVisible();
    expect(screen.getByRole("link", { name: metrics.back })).toHaveAttribute(
      "href",
      "/beta/autonomous-sourcing",
    );
    expect(
      screen.getByRole("heading", { level: 2, name: metrics.groups.all }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 2, name: metrics.roles.heading }),
    ).toBeVisible();
  });

  it("groups the cycles by number with the number of Roles that ran one", () => {
    showAcross();

    const rows = bodyRows(`Approval by cycle, ${metrics.groups.all}`);
    expect(within(rows[0]!).getByText("Cycle 1")).toBeVisible();
    expect(within(rows[0]!).getByText("3 Roles")).toBeVisible();
    expect(within(rows[0]!).getByText("6 of 11 approved (55%)")).toBeVisible();
    expect(within(rows[0]!).getByText("11 of 14 decided")).toBeVisible();
    expect(within(rows[1]!).getByText("Cycle 2")).toBeVisible();
    expect(within(rows[1]!).getByText("2 Roles")).toBeVisible();
    expect(
      within(rows[0]!).queryByText(
        copy.role.activity.cycles.statuses.completed,
      ),
    ).toBeNull();
  });

  it("shows a decision time of one minute and 35 seconds and one of five minutes", () => {
    showAcross();

    expect(
      within(tile(metrics.stats.median)).getByText("1 min 35 s"),
    ).toBeVisible();
    expect(
      within(tile(metrics.stats.slowest)).getByText("5 min"),
    ).toBeVisible();
  });

  it("lists each Role with a link to its own metrics, and a Role that is not listed without one", () => {
    showAcross();

    const rows = bodyRows(metrics.roles.label);
    expect(rows).toHaveLength(3);
    const first = within(rows[0]!).getByRole("link", {
      name: "Staff Engineer",
    });
    expect(first).toHaveAttribute(
      "href",
      `/beta/autonomous-sourcing/${metricsRoleId}/metrics`,
    );
    expect(
      within(rows[1]!).getByRole("link", { name: "Designer" }),
    ).toHaveAttribute(
      "href",
      `/beta/autonomous-sourcing/${metricsRoleTwoId}/metrics`,
    );
    expect(within(rows[2]!).getByText(metrics.roles.notListed)).toBeVisible();
    expect(within(rows[2]!).queryByRole("link")).toBeNull();
    expect(metricsRoleThreeId).toBe("00000000-0000-4000-8000-000000000203");
    expect(within(rows[0]!).getByText("7 of 11 approved (64%)")).toBeVisible();
    expect(screen.getByText(metrics.roles.note)).toBeVisible();
  });

  it("draws a split that yields no group as empty across Roles, with the cautions at the page's level", () => {
    showAcross(
      ready({ ...acrossView, groups: [], split: "judge_prompt" }, "ready"),
    );

    expect(screen.getByText(metrics.noGroups.title)).toBeVisible();
    expect(screen.getByText(metrics.noGroups.description)).toBeVisible();
    expect(screen.queryByText(metrics.empty.title)).toBeNull();
    expect(
      screen.getByRole("heading", { level: 2, name: metrics.cautions.heading }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 2, name: metrics.roles.heading }),
    ).toBeVisible();
  });

  it("says Roles are mixed, and says nothing about settings unless they are the split", () => {
    showAcross();

    expect(screen.getByText(metrics.cautions.crossRole)).toBeVisible();
    expect(screen.queryByText(metrics.cautions.policy)).toBeNull();
  });

  it("leaves the Role table out and says why when the titles could not be read, keeping the figures", () => {
    showAcross(ready(acrossView, "unavailable"));

    expect(
      screen.getByText(metrics.roles.titlesUnavailable.title),
    ).toBeVisible();
    expect(
      screen.queryByRole("region", { name: metrics.roles.label }),
    ).toBeNull();
    expect(within(tile(metrics.stats.queue)).getByText("60%")).toBeVisible();
    expect(screen.queryByText(metrics.roles.notListed)).toBeNull();
  });

  it("says the Role list is cut when there are more Roles than it lists", () => {
    showAcross(ready({ ...acrossView, perRoleTruncated: true }, "ready"));

    expect(
      screen.getByText(
        "Showing 3 Roles. Choose a shorter window to see the rest.",
      ),
    ).toBeVisible();
  });

  it("draws an unavailable read as an alert, with no table and no zero", () => {
    showAcross({ outcome: noOutcome, status: "unavailable" });

    expect(screen.getByRole("alert")).toHaveTextContent(
      metrics.unavailable.title,
    );
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
  });

  it("draws a window with no cycle as empty across Roles", () => {
    showAcross(
      ready(
        toAutonomousSourcingMetricsView(
          "all",
          {
            ...applicationEmptyMetricsView,
            perRole: [],
            perRoleTruncated: false,
            scope: {
              ...applicationEmptyMetricsView.scope,
              roleId: null,
            },
          },
          metricsRoleTitles,
        ),
        "ready",
      ),
    );

    expect(
      screen.getByText(
        "No Role has a cycle in this window (30 days). Choose a longer window to see earlier cycles.".replace(
          "30 days",
          "All time",
        ),
      ),
    ).toBeVisible();
  });
});

describe("the cost and outcome sections of the Metrics screens", () => {
  const outcomeReady: AutonomousSourcingOutcomeState = {
    roleTitles: "not_needed",
    status: "ready",
    view: screenOutcomeRoleView,
  };
  const outcomeUnavailable: AutonomousSourcingOutcomeState = {
    status: "unavailable",
  };

  it("shows both sections on a Role's tab after the review figures, one level under the page title", () => {
    showRole(ready(roleView, "not_needed", outcomeReady));

    const headings = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings).toContain(metrics.cost.heading);
    expect(headings).toContain(metrics.outcomes.heading);
    expect(headings.indexOf(metrics.cautions.heading)).toBeLessThan(
      headings.indexOf(metrics.cost.heading),
    );
    expect(headings.indexOf(metrics.cost.heading)).toBeLessThan(
      headings.indexOf(metrics.outcomes.heading),
    );
    expect(
      screen.getByRole("heading", {
        level: 4,
        name: metrics.cost.engine.heading,
      }),
    ).toBeVisible();
    expect(screen.getAllByText("$0.04 per approved")).not.toHaveLength(0);
  });

  it("shows both sections at the page's own level across Roles, with the Role table", () => {
    showAcross(
      ready(acrossView, "ready", {
        ...outcomeReady,
        view: screenOutcomeAcrossView,
        roleTitles: "ready",
      }),
    );

    expect(
      screen.getByRole("heading", { level: 2, name: metrics.cost.heading }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 2, name: metrics.outcomes.heading }),
    ).toBeVisible();
    expect(
      screen.getByRole("region", { name: metrics.cost.roles.label }),
    ).toBeVisible();
  });

  it("draws an unavailable outcome read in its own sections and leaves the review figures", () => {
    showRole(ready(roleView, "not_needed", outcomeUnavailable));

    const alerts = screen.getAllByRole("alert");
    expect(alerts.map((alert) => alert.textContent)).toEqual([
      expect.stringContaining(metrics.cost.unavailable.title),
      expect.stringContaining(metrics.outcomes.unavailable.title),
    ]);
    expect(
      screen.getByRole("heading", { level: 3, name: metrics.groups.all }),
    ).toBeVisible();
    expect(tile(metrics.stats.queue)).toBeVisible();
    expect(screen.queryByText(/\$/u)).toBeNull();
  });

  it("draws an unavailable review read and still shows the cost and outcome figures with the controls and the time", () => {
    showRole({ outcome: outcomeReady, status: "unavailable" });

    expect(screen.getByRole("alert")).toHaveTextContent(
      metrics.unavailable.title,
    );
    expect(screen.getAllByText("$0.04 per approved")).not.toHaveLength(0);
    expect(
      screen.getByRole("region", { name: metrics.outcomes.heading }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: metrics.controls.windows.all }),
    ).toHaveAttribute("href", `${rolePath}?split=none&window=all`);
    expect(screen.getByText(/^Figures as of Nov 20, 2026/u)).toBeVisible();
  });

  it("keeps the controls, and draws no time, when every section is unavailable", () => {
    showRole({ outcome: outcomeUnavailable, status: "unavailable" });

    expect(screen.getAllByRole("alert")).toHaveLength(3);
    expect(
      screen.getByRole("link", { name: metrics.controls.windows[30] }),
    ).toBeVisible();
    expect(screen.queryByText(/Figures as of/u)).toBeNull();
  });

  it("shows the sections of a Role that has no cycle in the window", () => {
    showRole(
      ready(
        toAutonomousSourcingMetricsView(30, applicationEmptyMetricsView, null),
        "not_needed",
        outcomeReady,
      ),
      30,
    );

    expect(screen.getByText(metrics.empty.title)).toBeVisible();
    expect(
      screen.getByRole("region", { name: metrics.cost.heading }),
    ).toBeVisible();
  });
});
