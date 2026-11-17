import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  okCall,
  sourcingBriefChangedFixture,
  sourcingBriefEmptyFixture,
  sourcingBriefFixture,
  sourcingBriefReadyFixture,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingBriefCard } from "./sourcing-brief-card";

function modelOf(data: Parameters<typeof okCall<"sourcing_brief">>[1]) {
  const { view } = toToolCallView(okCall("sourcing_brief", data));
  if (view.state !== "ready" || !("brief" in view.model)) {
    throw new Error("expected a ready brief");
  }
  return view.model;
}

const row = (title: string) => {
  const found = screen
    .getAllByRole("listitem")
    .find((item) => within(item).queryByText(title) !== null);
  if (found === undefined) throw new Error(`No row for ${title}`);
  return within(found);
};

describe("SourcingBriefCard", () => {
  it("says an empty brief is not ready, with every required item open and nothing saved", () => {
    renderWithIntl(
      <SourcingBriefCard model={modelOf(sourcingBriefEmptyFixture)} />,
    );

    expect(screen.getByText("Search brief")).toBeVisible();
    expect(screen.getByText("Not ready")).toBeVisible();
    expect(screen.getByText("Nothing saved yet")).toBeVisible();
    expect(screen.getByText("4 required items are still open")).toBeVisible();
    expect(screen.getAllByText("Open")).toHaveLength(6);
    expect(screen.getAllByText("Required")).toHaveLength(4);
    expect(screen.getAllByText("Optional")).toHaveLength(2);
  });

  it("writes what each answered item holds, in words, and where it came from", () => {
    renderWithIntl(<SourcingBriefCard model={modelOf(sourcingBriefFixture)} />);

    expect(screen.getByText("Version 3")).toBeVisible();
    expect(screen.getByText("2 required items are still open")).toBeVisible();
    expect(
      row("Target companies").getByText(
        "Currently at Ramp, Brex, Mercury and 1 more",
      ),
    ).toBeVisible();
    expect(
      row("Location").getByText("In United States and Austin, TX; Hybrid"),
    ).toBeVisible();
    expect(row("Location").getByText("Answered")).toBeVisible();
    expect(row("Location").getByText("From you")).toBeVisible();
    expect(row("Compensation").getByText("Skipped")).toBeVisible();
    expect(row("Seniority").getByText("Open")).toBeVisible();
    expect(row("Seniority").getByText("Required")).toBeVisible();
  });

  it("says a ready brief is ready and shows education once it is required", () => {
    renderWithIntl(
      <SourcingBriefCard model={modelOf(sourcingBriefReadyFixture)} />,
    );

    expect(screen.getByText("Ready")).toBeVisible();
    expect(screen.getByText("Every required item is answered.")).toBeVisible();
    expect(row("Education").getByText("Required")).toBeVisible();
    expect(row("Education").getByText("Master's in finance")).toBeVisible();
    expect(row("Seniority").getByText("From the Role Brain")).toBeVisible();
    expect(
      row("Seniority").getByText(
        "Senior and Lead; 6 to 12 years; leads a team",
      ),
    ).toBeVisible();
    expect(
      row("Companies to exclude").getByText("No companies to exclude"),
    ).toBeVisible();
    expect(
      row("Compensation").getByText("$180,000 to $220,000; Plus equity"),
    ).toBeVisible();
    expect(
      row("Must-haves").getByText(
        "2 must-haves, including Led a payments team",
      ),
    ).toBeVisible();
    expect(
      row("Target companies").getByText("Series B fintechs; Ramp"),
    ).toBeVisible();
    expect(
      row("Location").getByText(
        "In United States and Austin, TX; open to relocation",
      ),
    ).toBeVisible();
  });

  it("names the list of items for assistive technology", () => {
    renderWithIntl(<SourcingBriefCard model={modelOf(sourcingBriefFixture)} />);

    expect(screen.getByRole("list", { name: "Brief items" })).toBeVisible();
  });

  it("draws no change block for a brief that changed nothing already answered", () => {
    renderWithIntl(
      <SourcingBriefCard model={modelOf(sourcingBriefReadyFixture)} />,
    );
    expect(screen.queryByText("What changed")).toBeNull();
  });

  it("shows an answer that changed as Before and After, with the way it moved said in words", () => {
    renderWithIntl(
      <SourcingBriefCard model={modelOf(sourcingBriefChangedFixture)} />,
    );

    const change = screen.getByRole("region", { name: "What changed" });
    expect(change).toBeVisible();
    expect(
      within(change).getByText("Brief version 7 to version 8"),
    ).toBeVisible();
    expect(within(change).getByText("Seniority")).toBeVisible();
    expect(change).toHaveTextContent("Before: Senior and Lead");
    expect(change).toHaveTextContent("After: Mid-level and Senior");
    expect(within(change).getByText("Lower than before")).toBeVisible();
  });
});
