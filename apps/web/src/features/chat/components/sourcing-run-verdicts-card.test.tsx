import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  okCall,
  sourcingRunVerdictsEmptyFixture,
  sourcingRunVerdictsFixture,
  sourcingRunVerdictsSampleFixture,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingRunVerdictsCard } from "./sourcing-run-verdicts-card";

function modelOf(data: Parameters<typeof okCall<"sourcing_run_verdicts">>[1]) {
  const { view } = toToolCallView(okCall("sourcing_run_verdicts", data));
  if (view.state !== "ready" || !("countedPeople" in view.model)) {
    throw new Error("expected a ready verdicts result");
  }
  return view.model;
}

describe("SourcingRunVerdictsCard", () => {
  it("says how many people were hidden and counts each verdict per requirement", () => {
    renderWithIntl(
      <SourcingRunVerdictsCard model={modelOf(sourcingRunVerdictsFixture)} />,
    );

    expect(screen.getByText("Who the judge left out")).toBeVisible();
    expect(
      screen.getByText("12 people were hidden by the judge in run 3."),
    ).toBeVisible();
    const list = screen.getByRole("list", {
      name: "Hidden people by requirement",
    });
    const [payments, led] = within(list).getAllByRole("listitem");
    expect(
      within(payments!).getByText("Worked on payments infrastructure"),
    ).toBeVisible();
    expect(
      within(payments!).getByText(
        "Not met 8 · Partly met 1 · Not enough evidence 2 · Met 1",
      ),
    ).toBeVisible();
    expect(
      within(led!).getByText(
        "Not met 3 · Partly met 5 · Not enough evidence 4 · Met 0",
      ),
    ).toBeVisible();
  });

  it("notes the protected requirements it counted without naming them", () => {
    renderWithIntl(
      <SourcingRunVerdictsCard model={modelOf(sourcingRunVerdictsFixture)} />,
    );

    expect(
      screen.getByText(
        "1 requirement is counted but not shown, because it tests a protected attribute.",
      ),
    ).toBeVisible();
  });

  it("says when the counts cover only a sample", () => {
    renderWithIntl(
      <SourcingRunVerdictsCard
        model={modelOf(sourcingRunVerdictsSampleFixture)}
      />,
    );

    expect(
      screen.getByText("These counts cover the first 2,000 of 2,400 people."),
    ).toBeVisible();
    expect(screen.queryByText(/counted but not shown/u)).toBeNull();
  });

  it("says nothing about a sample when every person was counted", () => {
    renderWithIntl(
      <SourcingRunVerdictsCard model={modelOf(sourcingRunVerdictsFixture)} />,
    );

    expect(screen.queryByText(/These counts cover/u)).toBeNull();
  });

  it("draws no person, link or explanation", () => {
    renderWithIntl(
      <SourcingRunVerdictsCard model={modelOf(sourcingRunVerdictsFixture)} />,
    );

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is an empty result when the judge hid no one", () => {
    const { view } = toToolCallView(
      okCall("sourcing_run_verdicts", sourcingRunVerdictsEmptyFixture),
    );
    expect(view.state).toBe("empty");
  });
});
