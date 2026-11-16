import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("next/navigation", () => import("@/test/next-navigation-search-stub"));

import {
  chatFixtureIds as ids,
  okCall,
  sourcingPackListFixture,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { PackPanelHostProvider } from "@/features/chat/pack-panel-host";
import { followHistory } from "@/test/next-navigation-search-stub";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingPackListCard } from "./sourcing-pack-list-card";

function modelOf(data: Parameters<typeof okCall<"sourcing_pack_list">>[1]) {
  const { view } = toToolCallView({
    ...okCall("sourcing_pack_list", data),
    // A tool call's id is a row id in a real chat, and the panel's URL checks it.
    toolCallId: "00000000-0000-4000-8000-000000000f99",
  });
  if (view.state !== "ready" || !("total" in view.model)) {
    throw new Error("expected a ready pack list");
  }
  return view.model;
}

describe("SourcingPackListCard", () => {
  it("shows each run with its status, counts and start in words", () => {
    renderWithIntl(
      <SourcingPackListCard model={modelOf(sourcingPackListFixture)} />,
    );

    const rows = within(
      screen.getByRole("list", { name: "Candidate packs" }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("Run 3")).toBeVisible();
    expect(within(rows[0]!).getByText("Searching")).toBeVisible();
    expect(
      within(rows[0]!).getByText("0 matches · 0 near misses"),
    ).toBeVisible();
    expect(
      within(rows[0]!).getByText("Search 1 · Started Nov 12, 2026"),
    ).toBeVisible();
    expect(within(rows[1]!).getByText("Finished")).toBeVisible();
    expect(
      within(rows[1]!).getByText("12 matches · 7 near misses"),
    ).toBeVisible();
  });

  it("links each run to its search thread", () => {
    renderWithIntl(
      <SourcingPackListCard model={modelOf(sourcingPackListFixture)} />,
    );

    expect(screen.getByRole("link", { name: "Run 2" })).toHaveAttribute(
      "href",
      `/roles/${ids.roleA1}/sourcing?thread=${ids.threadA1}`,
    );
  });

  it("says how many of the runs are shown when there are more", () => {
    const { rerender } = renderWithIntl(
      <SourcingPackListCard model={modelOf(sourcingPackListFixture)} />,
    );
    expect(screen.queryByText(/^Showing/u)).toBeNull();

    rerender(
      <SourcingPackListCard
        model={modelOf({ ...sourcingPackListFixture, total: 14 })}
      />,
    );

    expect(screen.getByText("Showing 2 of 14")).toBeVisible();
  });
});

describe("SourcingPackListCard opener", () => {
  let restore: () => void = () => undefined;
  beforeEach(() => {
    restore = followHistory();
  });
  afterEach(() => {
    restore();
  });

  it("opens each readable run in the panel and keeps the link of one that cannot be read yet", () => {
    renderWithIntl(
      <PackPanelHostProvider turnOf={new Map()}>
        <SourcingPackListCard model={modelOf(sourcingPackListFixture)} />
      </PackPanelHostProvider>,
    );
    // The first fixture run is still searching; the second is finished.
    expect(screen.getByRole("link", { name: "Run 3" })).toBeVisible();
    expect(
      screen.queryByRole("button", {
        name: "Open run 3 candidates in the panel",
      }),
    ).toBeNull();
    const open = screen.getByRole("button", {
      name: "Open run 2 candidates in the panel",
    });
    expect(screen.queryByRole("link", { name: "Run 2" })).toBeNull();
    expect(open).toHaveAttribute("aria-controls", "pack-panel");

    fireEvent.click(open);
    expect(new URLSearchParams(location.search).get("role")).toBe(ids.roleA1);
    expect(open).toHaveAttribute("aria-expanded", "true");
  });

  it("links the Sourcing tab for every run where the chat offers no panel", () => {
    renderWithIntl(
      <SourcingPackListCard model={modelOf(sourcingPackListFixture)} />,
    );
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
