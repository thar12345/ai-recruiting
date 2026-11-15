import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  sourcingFeedbackApprovalsOnlyFixture,
  sourcingFeedbackFixture,
} from "@/features/chat/chat-fixtures";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingFeedbackCard } from "./sourcing-feedback-card";

function draw(data: typeof sourcingFeedbackFixture) {
  renderWithIntl(
    <SourcingFeedbackCard
      model={toolResultViews.sourcing_feedback.toModel(data)}
    />,
  );
}

describe("SourcingFeedbackCard", () => {
  it("counts what was approved and rejected, and names the bulk-confirmed rejections apart", () => {
    draw(sourcingFeedbackFixture);

    expect(screen.getByText("What you decided")).toBeVisible();
    expect(
      screen.getByText("You approved 4 and rejected 8 across 2 runs."),
    ).toBeVisible();
    expect(
      screen.getByText("5 one at a time, 3 in a bulk confirmation"),
    ).toBeVisible();
  });

  it("lists each reason with its count, the brief item it points at and the way it leans, in words", () => {
    draw(sourcingFeedbackFixture);

    const list = screen.getByRole("list", { name: "Reasons for rejecting" });
    const senior = within(list)
      .getAllByRole("listitem")
      .find((item) => within(item).queryByText("Too senior") !== null)!;
    expect(senior).toHaveTextContent("5");
    expect(senior).toHaveTextContent(
      "2 one at a time, 3 in a bulk confirmation",
    );
    expect(senior).toHaveTextContent("Points at Seniority: lower");
    const industry = within(list)
      .getAllByRole("listitem")
      .find((item) => within(item).queryByText("Wrong industry") !== null)!;
    expect(industry).toHaveTextContent("Points at Target companies");
    expect(industry).not.toHaveTextContent("one at a time");
  });

  it("shows a Role Brain reason by its own text and a count of the Member's own wording with nothing else", () => {
    draw(sourcingFeedbackFixture);

    expect(screen.getByText("Role Brain: No agency recruiters")).toBeVisible();
    const custom = screen
      .getAllByRole("listitem")
      .find((item) => within(item).queryByText("Their own wording") !== null)!;
    expect(custom).toHaveTextContent("1");
    expect(custom).toHaveTextContent(
      "Not shown here, and never sent to the assistant.",
    );
  });

  it("says no reasons were given when only approvals were made", () => {
    draw(sourcingFeedbackApprovalsOnlyFixture);

    expect(screen.getByText("No reasons were given.")).toBeVisible();
    expect(
      screen.queryByRole("list", { name: "Reasons for rejecting" }),
    ).toBeNull();
    expect(
      screen.getByText("You approved 4 and rejected 0 across 2 runs."),
    ).toBeVisible();
  });
});
