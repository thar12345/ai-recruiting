import { act, fireEvent, screen, within } from "@testing-library/react";
import {
  Suspense,
  startTransition,
  use,
  useLayoutEffect,
  useState,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: vi.fn() }),
}));
vi.mock("../triage-actions", () => ({ refreshTriageThreadAction: vi.fn() }));

import { renderWithIntl } from "@/test/render-with-intl";

import {
  emptyTriageSearchQuery,
  type TriageSearchQuery,
} from "../triage-search-params";
import { ListControls, triageSearchDebounceMs } from "./list-controls";
import type { TriageFilterOptionsData } from "./triage-page-props";
import { TriageRefresher } from "./triage-refresher";

const warp = "a0000000-0000-4000-8000-000000000001";
const nimbus = "a0000000-0000-4000-8000-000000000002";
const sdr = "b0000000-0000-4000-8000-000000000001";
const ae = "b0000000-0000-4000-8000-000000000002";
const ml = "b0000000-0000-4000-8000-000000000003";

const options: TriageFilterOptionsData = {
  companies: [
    {
      companyId: nimbus,
      companyName: "Nimbus Health",
      roles: [{ assignedToActor: false, roleId: ml, roleTitle: "ML Engineer" }],
    },
    {
      companyId: warp,
      companyName: "Warp",
      roles: [
        { assignedToActor: false, roleId: ae, roleTitle: "Founding AE" },
        { assignedToActor: true, roleId: sdr, roleTitle: "Sr SDR" },
      ],
    },
  ],
  status: "ready",
};

function renderControls(
  props: Readonly<{
    filterOptions?: TriageFilterOptionsData;
    query?: Partial<TriageSearchQuery>;
    scope?: "all_roles" | "my_roles";
  }> = {},
) {
  const query = {
    ...emptyTriageSearchQuery,
    tab: "interested" as const,
    ...props.query,
  };
  const view = renderWithIntl(
    <TriageRefresher>
      <ListControls
        filterOptions={props.filterOptions ?? options}
        query={query}
        scope={props.scope ?? "my_roles"}
      />
    </TriageRefresher>,
  );
  const inline = view.container.querySelector(
    '[data-slot="triage-list-controls"] > div',
  ) as HTMLElement;
  return { inline: within(inline), query, view };
}

describe("ListControls", () => {
  beforeEach(() => {
    mocks.push.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("draws the four controls inline, and one Filter button for narrow screens", () => {
    const { inline } = renderControls();
    expect(inline.getByRole("combobox", { name: "Roles" })).toHaveTextContent(
      "My roles",
    );
    expect(
      inline.getByRole("combobox", { name: "Company or Role" }),
    ).toHaveAttribute("placeholder", "All Companies");
    expect(
      inline.getByRole("searchbox", { name: "Search replies" }),
    ).toHaveAttribute("placeholder", "Search by name or email");
    expect(
      inline.getByRole("checkbox", { name: "Show closed" }),
    ).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Filter" })).toHaveClass(
      "split:hidden",
    );
  });

  it("flow C2: choosing All roles writes the scope and drops the filter", async () => {
    const { inline } = renderControls({
      query: { roleId: sdr, companyId: warp },
    });
    const trigger = inline.getByRole("combobox", { name: "Roles" });
    await act(async () => {
      trigger.focus();
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
    });
    const allRoles = await screen.findByRole("option", { name: "All roles" });
    await act(async () => {
      allRoles.focus();
      fireEvent.keyDown(allRoles, { key: "Enter" });
    });
    expect(mocks.push).toHaveBeenCalledWith(
      "/triage?tab=interested&scope=all_roles",
      { scroll: false },
    );
  });

  it("flows C3–C4: the combobox lists My roles by Company and narrows on choice", async () => {
    const { inline } = renderControls();
    await act(async () => {
      fireEvent.click(inline.getByRole("button", { name: "Company or Role" }));
    });
    const listbox = await screen.findByRole("listbox");
    expect(
      within(listbox)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Warp", "Sr SDR"]);
    await act(async () => {
      fireEvent.click(within(listbox).getByRole("option", { name: "Sr SDR" }));
    });
    expect(mocks.push).toHaveBeenCalledWith(
      `/triage?tab=interested&company=${warp}&role=${sdr}`,
      { scroll: false },
    );
  });

  it("lists every Company's Roles under All roles", async () => {
    const { inline } = renderControls({ scope: "all_roles" });
    await act(async () => {
      fireEvent.click(inline.getByRole("button", { name: "Company or Role" }));
    });
    const listbox = await screen.findByRole("listbox");
    expect(
      within(listbox)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([
      "Nimbus Health",
      "ML Engineer",
      "Warp",
      "Founding AE",
      "Sr SDR",
    ]);
  });

  it("TS2: a chosen filter is a chip whose clear control names it", () => {
    const { inline } = renderControls({
      query: { companyId: warp, roleId: sdr, threadId: "t" },
    });
    expect(
      inline.queryByRole("combobox", { name: "Company or Role" }),
    ).toBeNull();
    expect(inline.getByText("Warp, Sr SDR")).toBeVisible();
    fireEvent.click(inline.getByRole("button", { name: "Clear Warp, Sr SDR" }));
    expect(mocks.push).toHaveBeenCalledWith("/triage?tab=interested&thread=t", {
      scroll: false,
    });
  });

  it("names a Company chip, and says so when the options cannot name the filter", () => {
    const view = renderControls({ query: { companyId: warp } });
    expect(view.inline.getByText("Warp")).toBeVisible();
    view.view.unmount();
    const unknown = renderControls({
      filterOptions: { correlationId: "synthetic", status: "unavailable" },
      query: { companyId: warp },
    });
    expect(
      unknown.inline.getByText("Filtered (name unavailable)"),
    ).toBeVisible();
    expect(
      unknown.inline.getByRole("button", { name: "Clear this filter" }),
    ).toBeVisible();
  });

  it("flow C5: search follows typing after it settles, and Enter at once", () => {
    vi.useFakeTimers();
    const { inline } = renderControls();
    const search = inline.getByRole("searchbox", { name: "Search replies" });
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: "zha" } });
    expect(search).toHaveAttribute("data-triage-dirty", "true");
    fireEvent.change(search, { target: { value: "zhang" } });
    act(() => {
      vi.advanceTimersByTime(triageSearchDebounceMs - 1);
    });
    expect(mocks.push).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith("/triage?tab=interested&q=zhang", {
      scroll: false,
    });

    mocks.push.mockReset();
    fireEvent.change(search, { target: { value: "dana " } });
    fireEvent.submit(search.closest("form") as HTMLFormElement);
    expect(mocks.push).toHaveBeenCalledWith("/triage?tab=interested&q=dana", {
      scroll: false,
    });
    act(() => {
      vi.advanceTimersByTime(triageSearchDebounceMs);
    });
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });

  it("clearing the search drops it, and the field follows the address", () => {
    const { query, view } = renderControls({ query: { search: "zhang" } });
    const search = screen.getAllByRole("searchbox")[0] as HTMLInputElement;
    expect(search.value).toBe("zhang");
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.submit(search.closest("form") as HTMLFormElement);
    expect(mocks.push).toHaveBeenCalledWith("/triage?tab=interested", {
      scroll: false,
    });
    view.rerender(
      <TriageRefresher>
        <ListControls
          filterOptions={options}
          query={{ ...query, search: null }}
          scope="my_roles"
        />
      </TriageRefresher>,
    );
    expect(search.value).toBe("");
    expect(search).not.toHaveAttribute("data-triage-dirty");
  });

  it("flow C6: Show closed writes closed=1", () => {
    const { inline } = renderControls();
    fireEvent.click(inline.getByRole("checkbox", { name: "Show closed" }));
    expect(mocks.push).toHaveBeenCalledWith("/triage?tab=interested&closed=1", {
      scroll: false,
    });
  });

  it("flow C6: Show closed shows the press while the list is on its way", async () => {
    // As in the App Router, the address changes only when the navigation's
    // transition lands, so the box cannot wait for the address to draw it.
    const pending = new Promise<TriageSearchQuery>(() => undefined);
    const landed = Object.assign(
      Promise.resolve({
        ...emptyTriageSearchQuery,
        tab: "interested" as const,
      }),
      {
        status: "fulfilled",
        value: { ...emptyTriageSearchQuery, tab: "interested" as const },
      },
    );
    let navigate: () => void = () => undefined;
    function Route({ address }: { address: Promise<TriageSearchQuery> }) {
      return (
        <ListControls
          filterOptions={options}
          query={use(address)}
          scope="my_roles"
        />
      );
    }
    function Router() {
      const [address, setAddress] =
        useState<Promise<TriageSearchQuery>>(landed);
      useLayoutEffect(() => {
        navigate = () => setAddress(pending);
      }, []);
      return (
        <Suspense>
          <Route address={address} />
        </Suspense>
      );
    }
    mocks.push.mockImplementation(() => startTransition(() => navigate()));

    const view = renderWithIntl(
      <TriageRefresher>
        <Router />
      </TriageRefresher>,
    );
    const inline = within(
      view.container.querySelector(
        '[data-slot="triage-list-controls"] > div',
      ) as HTMLElement,
    );
    const box = inline.getByRole("checkbox", { name: "Show closed" });
    await act(async () => {
      fireEvent.click(box);
    });
    expect(mocks.push).toHaveBeenCalledWith("/triage?tab=interested&closed=1", {
      scroll: false,
    });
    expect(box).toHaveAttribute("aria-checked", "true");
  });

  it("the Filter sheet holds the same four controls", async () => {
    renderControls();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    });
    const sheet = await screen.findByRole("dialog", { name: "Filter" });
    expect(
      within(sheet).getByRole("combobox", { name: "Roles" }),
    ).toBeVisible();
    expect(
      within(sheet).getByRole("combobox", { name: "Company or Role" }),
    ).toBeVisible();
    expect(
      within(sheet).getByRole("searchbox", { name: "Search replies" }),
    ).toBeVisible();
    expect(
      within(sheet).getByRole("checkbox", { name: "Show closed" }),
    ).toBeVisible();
  });
});
