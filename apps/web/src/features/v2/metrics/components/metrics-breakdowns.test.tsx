import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import { availabilityOf, scopeRoles, summarise } from "../metrics-figures";
import { MetricsBreakdowns } from "./metrics-breakdowns";

const { breakdowns, unavailable } = englishMessages.V2.Metrics;

function renderBreakdowns(
  roleIds: ReturnType<typeof scopeRoles>,
  state: Parameters<typeof availabilityOf>[0] = "default",
) {
  return renderWithIntl(
    <MetricsBreakdowns
      availability={availabilityOf(state)}
      summary={summarise(roleIds, "90")}
    />,
  );
}

function section(title: string): HTMLElement {
  return screen.getByRole("region", { name: title });
}

describe("MetricsBreakdowns", () => {
  it("shows how many more decisions a group needs, instead of a rate", () => {
    renderBreakdowns(scopeRoles({ companyId: null, roleId: null }));

    const member = within(section(breakdowns.group.title))
      .getByText(breakdowns.rows.member)
      .closest("li");
    expect(member).toHaveTextContent("4 of 10 needed");
    expect(member).not.toHaveTextContent("%");
  });

  it("says the signal rows overlap and adds no total", () => {
    renderBreakdowns(scopeRoles({ companyId: null, roleId: null }));

    const signals = section(breakdowns.signal.title);
    expect(within(signals).getByText(breakdowns.signal.note)).toBeVisible();
    expect(within(signals).getAllByRole("listitem")).toHaveLength(5);
    expect(
      within(signals).queryByText(/total/iu, { selector: "li *" }),
    ).toBeNull();
  });

  it("keeps second looks out of the queue figures and says so", () => {
    renderBreakdowns(scopeRoles({ companyId: null, roleId: null }));

    expect(
      within(section(breakdowns.verdict.title)).getByText(
        /never mixed into the queue/iu,
      ),
    ).toBeVisible();
    expect(
      within(section(breakdowns.verdict.title)).getAllByRole("listitem"),
    ).toHaveLength(2);
  });

  it("adds By cycle for one role only", () => {
    const { unmount } = renderBreakdowns(["fe"]);
    expect(section(breakdowns.cycle.title)).toBeVisible();
    unmount();

    renderBreakdowns(["fe", "pe"]);
    expect(
      screen.queryByRole("region", { name: breakdowns.cycle.title }),
    ).not.toBeInTheDocument();
  });

  it("reads each section as Unavailable when the review read fails", () => {
    renderBreakdowns(["fe"], "review-unavailable");

    for (const title of [
      breakdowns.verdict.title,
      breakdowns.group.title,
      breakdowns.signal.title,
      breakdowns.cycle.title,
    ]) {
      expect(within(section(title)).getByText(unavailable.value)).toBeVisible();
      expect(within(section(title)).queryByRole("listitem")).toBeNull();
    }
  });
});
