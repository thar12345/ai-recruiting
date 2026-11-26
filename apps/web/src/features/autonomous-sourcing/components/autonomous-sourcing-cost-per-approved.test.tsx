import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import type {
  AutonomousSourcingCostPerApprovedView,
  AutonomousSourcingOutcomeState,
} from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-state";
import {
  screenOutcomeAcrossView,
  screenOutcomeEmptyView,
  screenOutcomeRoleView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-outcome-metrics-test-fixtures";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  AutonomousSourcingCostPerApproved,
  AutonomousSourcingCostPerApprovedFigure,
} from "./autonomous-sourcing-cost-per-approved";

const cost = englishMessages.Product.AutonomousSourcing.metrics.cost;
const roleCopy = englishMessages.Product.AutonomousSourcing.metrics.roles;

const ready = (
  view = screenOutcomeRoleView,
  roleTitles: "ready" | "unavailable" | "not_needed" = "not_needed",
): AutonomousSourcingOutcomeState => ({ roleTitles, status: "ready", view });

function showFigure(view: AutonomousSourcingCostPerApprovedView) {
  return renderWithIntl(
    <div data-testid="figure">
      <AutonomousSourcingCostPerApprovedFigure cost={view} />
    </div>,
  );
}
function show(state: AutonomousSourcingOutcomeState = ready()) {
  return renderWithIntl(
    <AutonomousSourcingCostPerApproved
      level={3}
      state={state}
      windowLabel="90 days"
    />,
  );
}

describe("AutonomousSourcingCostPerApprovedFigure", () => {
  it("shows an amount with how many costs are unknown and a note on few approvals", () => {
    showFigure({
      approved: 4,
      fewApprovals: true,
      kind: "amount",
      knownUsd: 0.17,
      perApprovedUsd: 0.0425,
      unknownCount: 6,
    });

    const figure = screen.getByTestId("figure");
    expect(within(figure).getByText("$0.04 per approved")).toBeVisible();
    expect(
      within(figure).getByText("6 costs with an unknown amount"),
    ).toBeVisible();
    expect(
      within(figure).getByText("Only 4 approvals, so this may move a lot."),
    ).toBeVisible();
  });

  it("writes money in whole cents, and an amount under a cent as less than a cent, never as nothing", () => {
    const amount = (perApprovedUsd: number) => ({
      approved: 12,
      fewApprovals: false,
      kind: "amount" as const,
      knownUsd: perApprovedUsd * 12,
      perApprovedUsd,
      unknownCount: 0,
    });
    const { rerender } = showFigure(amount(1.239));
    expect(screen.getByText("$1.24 per approved")).toBeVisible();
    for (const [value, text] of [
      [0.0123, "$0.01 per approved"],
      [0.0049, "Less than $0.01 per approved"],
      [0.000001, "Less than $0.01 per approved"],
      [0, "$0.00 per approved"],
    ] as const) {
      rerender(
        <div data-testid="figure">
          <AutonomousSourcingCostPerApprovedFigure cost={amount(value)} />
        </div>,
      );
      expect(screen.getByText(text)).toBeVisible();
    }
  });

  it("leaves the few approvals note out from ten approvals and says when nothing is unknown", () => {
    showFigure({
      approved: 10,
      fewApprovals: false,
      kind: "amount",
      knownUsd: 0.5,
      perApprovedUsd: 0.05,
      unknownCount: 0,
    });

    const figure = screen.getByTestId("figure");
    expect(within(figure).getByText("No unknown costs")).toBeVisible();
    expect(within(figure).queryByText(/Only/u)).toBeNull();
  });

  it("reads a cost with no known amount as unknown and never as dollars", () => {
    showFigure({ approved: 12, kind: "unknown", unknownCount: 1 });

    const figure = screen.getByTestId("figure");
    expect(within(figure).getByText("Unknown")).toBeVisible();
    expect(
      within(figure).getByText("1 cost with an unknown amount"),
    ).toBeVisible();
    expect(within(figure).queryByText(/\$/u)).toBeNull();
  });

  it("shows a dash for no approvals with its words for a screen reader", () => {
    showFigure({ kind: "no_approvals" });

    const figure = screen.getByTestId("figure");
    expect(within(figure).getByText("—")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(figure).getByText(cost.figure.noApprovalsLabel)).toHaveClass(
      "sr-only",
    );
  });

  it("says why a side is not comparable and shows no number", () => {
    showFigure({ kind: "not_comparable", reason: "crustdata" });
    expect(screen.getByText("Not comparable")).toBeVisible();
    expect(screen.getByText(cost.figure.notComparableCrustdata)).toBeVisible();
    expect(screen.queryByText(/\$/u)).toBeNull();
  });

  it("says that only the Exa runs are compared when the runs were mixed", () => {
    showFigure({ kind: "not_comparable", reason: "mixed" });
    expect(screen.getByText(cost.figure.notComparableMixed)).toBeVisible();
  });

  it("says there is no chat-driven search", () => {
    showFigure({ kind: "no_chat_runs" });
    expect(screen.getByText(cost.figure.noChatRuns)).toBeVisible();
  });
});

describe("AutonomousSourcingCostPerApproved", () => {
  it("compares the engine with chat-driven sourcing, each with two figures and its unknown costs", () => {
    show();

    expect(
      screen.getByRole("region", { name: cost.heading }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: cost.heading }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 4, name: cost.engine.heading }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 4, name: cost.chat.heading }),
    ).toBeVisible();
    const engine = screen.getByRole("region", { name: cost.engine.heading });
    expect(within(engine).getByText("$0.04 per approved")).toBeVisible();
    expect(within(engine).getByText("$0.06 per approved")).toBeVisible();
    expect(
      within(engine).getByText(
        "$0.06 per approved counted against the monthly cap",
      ),
    ).toBeVisible();
    expect(
      within(engine).getAllByText(/costs with an unknown amount/u),
    ).toHaveLength(2);
    expect(within(engine).getByText("4 approvals by Members")).toBeVisible();
    expect(
      within(engine).getByText(
        "No replays in this window: $0.00 known and no unknown costs. Replay spend is counted on its own and is part of neither figure.",
      ),
    ).toBeVisible();
    const chat = screen.getByRole("region", { name: cost.chat.heading });
    // 6.5 and 7.4 cents are both $0.07 in whole cents.
    expect(within(chat).getAllByText("$0.07 per approved")).toHaveLength(2);
    expect(within(chat).getByText("2 approvals on Exa runs")).toBeVisible();
    expect(
      within(chat).getByText(
        "1 agent chat turn could not be assigned to a Role and is left out of the conversation figure.",
      ),
    ).toBeVisible();
    expect(
      within(chat).getByText("2 Exa runs and no Crustdata runs"),
    ).toBeVisible();
  });

  it("states how to read the costs", () => {
    show();

    const list = within(
      screen.getByRole("region", { name: cost.cautions.heading }),
    ).getAllByRole("listitem");
    expect(list.map((item) => item.textContent)).toEqual([
      cost.cautions.floor,
      cost.cautions.chatSearch,
      "A cost per approved candidate is shown from one approval, with a note under 10 approvals.",
    ]);
  });

  it("draws a Role that chatted on Crustdata only as not comparable on the chat side", () => {
    const view = {
      ...screenOutcomeRoleView,
      chat: {
        ...screenOutcomeRoleView.chat,
        includingConversation: {
          kind: "not_comparable" as const,
          reason: "crustdata" as const,
        },
        searchAndJudging: {
          kind: "not_comparable" as const,
          reason: "crustdata" as const,
        },
      },
    };
    show(ready(view));

    const chat = screen.getByRole("region", { name: cost.chat.heading });
    expect(within(chat).getAllByText("Not comparable")).toHaveLength(2);
    expect(within(chat).queryByText(/\$/u)).toBeNull();
    const engine = screen.getByRole("region", { name: cost.engine.heading });
    expect(within(engine).getByText("$0.04 per approved")).toBeVisible();
  });

  it("writes a cap-counted amount under a cent as less than a cent", () => {
    show(
      ready({
        ...screenOutcomeRoleView,
        engine: {
          ...screenOutcomeRoleView.engine,
          countedAgainstCapUsd: 0.004,
        },
      }),
    );

    expect(
      screen.getByText(
        "Less than $0.01 per approved counted against the monthly cap",
      ),
    ).toBeVisible();
  });

  it("says how many approvals on Crustdata runs are left out", () => {
    const view = {
      ...screenOutcomeRoleView,
      chat: { ...screenOutcomeRoleView.chat, approvedOnCrustdataRuns: 3 },
    };
    show(ready(view));

    expect(
      screen.getByText(
        "3 approvals on Crustdata runs are not counted in these figures.",
      ),
    ).toBeVisible();
  });

  it("draws no approvals as an empty state with the window", () => {
    show(ready(screenOutcomeEmptyView));

    expect(screen.getByText(cost.empty.title)).toBeVisible();
    expect(
      screen.getByText(
        "Neither autonomous sourcing nor chat-driven sourcing has an approved candidate to divide a cost by in this window (90 days). Choose a longer window to see earlier approvals.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/\$/u)).toBeNull();
  });

  it("draws an unavailable read as an alert and no number", () => {
    show({ status: "unavailable" });

    expect(screen.getByRole("alert")).toHaveTextContent(cost.unavailable.title);
    expect(screen.queryByText(/\$/u)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("lists each Role across Roles with a link, its approvals and both sides' figures", () => {
    show(ready(screenOutcomeAcrossView, "ready"));

    const table = within(
      screen.getByRole("region", { name: cost.roles.label }),
    ).getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(
      within(rows[0]!).getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute(
      "href",
      "/beta/autonomous-sourcing/00000000-0000-4000-8000-000000000201/metrics",
    );
    expect(within(rows[0]!).getByText("4")).toBeVisible();
    expect(within(rows[0]!).getByText("$0.04 per approved")).toBeVisible();
    expect(within(rows[1]!).getByText("Not comparable")).toBeVisible();
    expect(within(rows[2]!).getByText(roleCopy.notListed)).toBeVisible();
    expect(within(rows[2]!).queryByRole("link")).toBeNull();
  });

  it("leaves the Role table out and says why when the titles could not be read", () => {
    show(ready(screenOutcomeAcrossView, "unavailable"));

    expect(screen.getByText(roleCopy.titlesUnavailable.title)).toBeVisible();
    expect(screen.queryByRole("region", { name: cost.roles.label })).toBeNull();
    expect(screen.getByText("$0.06 per approved")).toBeVisible();
  });

  it("says the Role list is cut", () => {
    show(
      ready({ ...screenOutcomeAcrossView, perRoleTruncated: true }, "ready"),
    );

    expect(
      screen.getByText(
        "Showing 3 Roles. Choose a shorter window to see the rest.",
      ),
    ).toBeVisible();
  });
});
