import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  okCall,
  sourcingBriefChangedFixture,
  sourcingBriefEmptyFixture,
  sourcingBriefFixture,
  sourcingBriefReadyFixture,
} from "@/features/chat/chat-fixtures";
import { BriefUpdatedItemsProvider } from "@/features/chat/brief-updated-items-context";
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
  it("shows an empty brief item by item as not set, with no required item and nothing saved", () => {
    renderWithIntl(
      <SourcingBriefCard model={modelOf(sourcingBriefEmptyFixture)} />,
    );

    expect(screen.getByText("What I have so far")).toBeVisible();
    expect(screen.getByText("7 gaps")).toBeVisible();
    expect(screen.getByText("Nothing saved yet")).toBeVisible();
    expect(
      screen.getByText(
        "Approve the Role's Role Brain before a search can start.",
      ),
    ).toBeVisible();
    expect(screen.getAllByText("Not set")).toHaveLength(7);
    expect(screen.getAllByText("—")).toHaveLength(7);
    expect(screen.queryByText("Required")).toBeNull();
    expect(screen.queryByText("Optional")).toBeNull();
    expect(row("Company type").getByText("Not set")).toBeVisible();
  });

  it("says Not sure and No preference for skipped items, and where each answer came from", () => {
    renderWithIntl(<SourcingBriefCard model={modelOf(sourcingBriefFixture)} />);

    expect(screen.getByText("Version 3")).toBeVisible();
    expect(screen.getByText("3 gaps")).toBeVisible();
    expect(
      screen.getByText(
        "A question is waiting for your answer before a search can start.",
      ),
    ).toBeVisible();
    expect(
      row("Target companies").getByText(
        "Currently at Ramp, Brex, Mercury and 1 more",
      ),
    ).toBeVisible();
    expect(
      row("Location").getByText("In United States and Austin, TX; Hybrid"),
    ).toBeVisible();
    expect(row("Location").getByText("Answered")).toBeInTheDocument();
    expect(row("Location").getByText("From you")).toBeVisible();
    expect(row("Compensation").getByText("No preference")).toBeVisible();
    expect(row("Compensation").getByText("Skipped")).toBeInTheDocument();
    expect(row("Companies to exclude").getByText("Not sure")).toBeVisible();
    expect(row("Seniority").getByText("Not set")).toBeVisible();
    expect(row("Seniority").getByText("Open")).toBeInTheDocument();
  });

  it("says there is enough to search and marks what the Role Brain filled", () => {
    renderWithIntl(
      <SourcingBriefCard model={modelOf(sourcingBriefReadyFixture)} />,
    );

    expect(screen.getByText("Enough to search")).toBeVisible();
    expect(
      screen.getByText("Everything the brief asks about is set."),
    ).toBeVisible();
    expect(screen.queryByText(/gaps?$/u)).toBeNull();
    expect(row("Education").getByText("Master's in finance")).toBeVisible();
    expect(row("Seniority").getByText("Role Brain")).toBeVisible();
    expect(row("Seniority").queryByText("From you")).toBeNull();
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
      row("Company type").getByText(
        "fintech; Series B and Series C funding; Raised at least $50,000,000; High growth",
      ),
    ).toBeVisible();
    expect(
      row("Location").getByText(
        "In United States and Austin, TX; open to relocation",
      ),
    ).toBeVisible();
  });

  it("says a brief with gaps is still enough to search when nothing blocks it", () => {
    renderWithIntl(
      <SourcingBriefCard
        model={modelOf({
          ...sourcingBriefFixture,
          brief: { ...sourcingBriefFixture.brief, pendingQuestion: null },
          readiness: { blockers: [], openItems: [], ready: true },
        })}
      />,
    );

    expect(screen.getByText("Enough to search")).toBeVisible();
    expect(
      screen.getByText("3 items are not set; the search leaves them open"),
    ).toBeVisible();
  });

  it("says Not ready when something blocks the search and no item is open", () => {
    renderWithIntl(
      <SourcingBriefCard
        model={modelOf({
          ...sourcingBriefReadyFixture,
          readiness: {
            blockers: ["role_brain_changed_since_approval"],
            openItems: [],
            ready: false,
          },
        })}
      />,
    );

    expect(screen.getByText("Not ready")).toBeVisible();
    expect(
      screen.getByText(
        "Approve the Role Brain's latest changes before a search can start.",
      ),
    ).toBeVisible();
  });

  it("draws a result stored before blockers existed without a reason line", () => {
    renderWithIntl(
      <SourcingBriefCard
        model={modelOf({
          ...sourcingBriefReadyFixture,
          readiness: { openRequiredItems: [], ready: false },
        })}
      />,
    );

    expect(screen.getByText("Not ready")).toBeVisible();
    expect(screen.queryByText(/before a search can start/u)).toBeNull();
  });

  it("marks the items that changed since the brief drawn before it", () => {
    renderWithIntl(
      <BriefUpdatedItemsProvider value={["location"]}>
        <SourcingBriefCard model={modelOf(sourcingBriefFixture)} />
      </BriefUpdatedItemsProvider>,
    );
    expect(row("Location").getByText("Updated")).toBeVisible();
    expect(row("Seniority").queryByText("Updated")).toBeNull();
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
