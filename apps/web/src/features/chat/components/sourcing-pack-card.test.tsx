import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds as ids,
  okCall,
  sourcingPackFixture,
  sourcingPackMatchesOnlyFixture,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingPackCard } from "./sourcing-pack-card";

function modelOf(
  data: Parameters<typeof okCall<"sourcing_pack">>[1],
  suppressedPersonIds?: readonly string[],
) {
  const checkedPersonIds = [
    ...data.matchCandidates,
    ...data.nearMissCandidates,
  ].map((candidate) => candidate.personId);
  const { view } = toToolCallView(
    okCall(
      "sourcing_pack",
      data,
      suppressedPersonIds === undefined
        ? undefined
        : { checkedPersonIds, suppressedPersonIds },
    ),
  );
  if (view.state !== "ready" || !("requirementLabels" in view.model)) {
    throw new Error("expected a ready pack");
  }
  return view.model;
}

describe("SourcingPackCard", () => {
  it("shows the run, its counts and its status in words", () => {
    renderWithIntl(<SourcingPackCard model={modelOf(sourcingPackFixture)} />);

    expect(screen.getByText("Run 2")).toBeVisible();
    expect(screen.getByText("Search 1")).toBeVisible();
    expect(screen.getByText("12 matches · 2 near misses")).toBeVisible();
    expect(screen.getByText("Finished")).toBeVisible();
  });

  it("shows the first five initials of each band and counts the rest of the band's total", () => {
    renderWithIntl(<SourcingPackCard model={modelOf(sourcingPackFixture)} />);

    const matches = within(screen.getByRole("list", { name: "Matches" }));
    expect(
      matches.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(["AL", "GH", "LT", "MM", "JW", "+7"]);
    expect(screen.queryByText("SB")).toBeNull();
    expect(screen.queryByText("RK")).toBeNull();
    const nearMisses = within(
      screen.getByRole("list", { name: "Near misses" }),
    );
    expect(
      nearMisses.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(["DR", "KT"]);
  });

  it("counts a band by its total when the pack read fewer candidates than it holds", () => {
    renderWithIntl(
      <SourcingPackCard
        model={modelOf({ ...sourcingPackFixture, nearMisses: 6 })}
      />,
    );

    const nearMisses = within(
      screen.getByRole("list", { name: "Near misses" }),
    );
    expect(
      nearMisses.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(["DR", "KT", "+4"]);
  });

  it("lists six requirement labels, protected ones included, and counts the rest", () => {
    renderWithIntl(<SourcingPackCard model={modelOf(sourcingPackFixture)} />);

    const labels = within(screen.getByRole("list", { name: "Requirements" }));
    expect(
      labels.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual([
      "Held the role for two years",
      "Built a payments product",
      "Early career builder",
      "Owned a ledger or billing system",
      "Scaled a team past ten people",
      "Worked in a regulated market",
      "+2 more",
    ]);
  });

  it("opens the Sourcing tab on the pack's thread", () => {
    renderWithIntl(<SourcingPackCard model={modelOf(sourcingPackFixture)} />);

    const open = screen.getByRole("link", { name: "Open run 2 in Sourcing" });
    expect(open).toHaveTextContent("Open");
    expect(open).toHaveAttribute(
      "href",
      `/roles/${ids.roleA1}/sourcing?thread=${ids.threadA1}`,
    );
  });

  it("offers no contact action at all", () => {
    renderWithIntl(<SourcingPackCard model={modelOf(sourcingPackFixture)} />);

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("labels a suppressed candidate in words, next to their initials only", () => {
    renderWithIntl(
      <SourcingPackCard
        model={modelOf(sourcingPackFixture, [ids.person(3)])}
      />,
    );

    const suppressed = screen.getAllByText("Suppressed");
    expect(suppressed).toHaveLength(1);
    const item = suppressed[0]?.closest("li");
    expect(item).toHaveTextContent("LT");
    expect(item).not.toHaveTextContent("AL");
  });

  it("matches a suppressed person whatever the case of their id", () => {
    renderWithIntl(
      <SourcingPackCard
        model={modelOf(sourcingPackFixture, [ids.person(1).toUpperCase()])}
      />,
    );

    expect(screen.getByText("Suppressed").closest("li")).toHaveTextContent(
      "AL",
    );
  });

  it("draws no label when the list was checked and is empty", () => {
    renderWithIntl(
      <SourcingPackCard model={modelOf(sourcingPackFixture, [])} />,
    );

    expect(screen.queryByText("Suppressed")).toBeNull();
    expect(screen.getByText("AL")).toBeVisible();
  });

  it("draws the initials with no label when nobody checked, as for a call streamed live", () => {
    renderWithIntl(<SourcingPackCard model={modelOf(sourcingPackFixture)} />);

    expect(screen.queryByText("Suppressed")).toBeNull();
    expect(screen.getByText("AL")).toBeVisible();
  });

  it("draws a pack that is still scoring with matches only and singular copy", () => {
    renderWithIntl(
      <SourcingPackCard
        model={modelOf({
          ...sourcingPackMatchesOnlyFixture,
          matches: 1,
          matchCandidates: sourcingPackMatchesOnlyFixture.matchCandidates.slice(
            0,
            1,
          ),
        })}
      />,
    );

    expect(screen.getByText("Scoring candidates")).toBeVisible();
    expect(screen.getByText("1 match · 0 near misses")).toBeVisible();
    expect(screen.queryByRole("list", { name: "Near misses" })).toBeNull();
    expect(screen.getByRole("list", { name: "Requirements" })).toBeVisible();
    expect(screen.queryByText(/more$/u)).toBeNull();
  });

  it("never draws a name or a person id", () => {
    const { container } = renderWithIntl(
      <SourcingPackCard model={modelOf(sourcingPackFixture)} />,
    );

    expect(container).not.toHaveTextContent(ids.person(1));
    expect(container).not.toHaveTextContent(ids.candidate(1));
  });
});
