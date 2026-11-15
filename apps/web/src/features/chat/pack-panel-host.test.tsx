import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => import("@/test/next-navigation-search-stub"));

import { followHistory } from "@/test/next-navigation-search-stub";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  PackPanelHostProvider,
  toolCallTurns,
  usePackPanelHost,
} from "./pack-panel-host";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const opener = { packId: id(1), roleId: id(2), toolCallId: id(3) };

function Probe() {
  const host = usePackPanelHost();
  if (host === null) return <p>no host</p>;
  return (
    <>
      <button onClick={() => host.openPack(opener)} type="button">
        open
      </button>
      <button onClick={host.closePack} type="button">
        close
      </button>
      <button onClick={() => host.setPlace({ tab: "approved" })} type="button">
        tab
      </button>
      <button onClick={() => host.refreshPack(id(1))} type="button">
        refresh
      </button>
      <p data-testid="state">
        {host.location === null
          ? "closed"
          : `${host.location.packId}|${host.location.tab}|${host.location.candidateId ?? "none"}|${host.refreshVersion}`}
      </p>
      <p data-testid="turn">{host.turnIdOf(id(3).toUpperCase()) ?? "none"}</p>
    </>
  );
}

let restore: () => void = () => undefined;
beforeEach(() => {
  restore = followHistory();
});
afterEach(() => {
  vi.restoreAllMocks();
  restore();
});

const state = () => screen.getByTestId("state").textContent;
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

describe("toolCallTurns", () => {
  it("maps each tool call to the turn it was made in, case-insensitively, and ignores other parts", () => {
    const turns = toolCallTurns([
      {
        blocks: [
          { part: { type: "display" } },
          { part: { call: { toolCallId: id(3).toUpperCase() }, type: "tool" } },
        ],
        turnId: id(10),
      },
      {
        blocks: [{ part: { call: { toolCallId: id(4) }, type: "tool" } }],
        turnId: id(11),
      },
    ]);
    expect(turns.get(id(3))).toBe(id(10));
    expect(turns.get(id(4))).toBe(id(11));
    expect(turns.size).toBe(2);
  });

  it("keeps the first turn a call appears in", () => {
    const call = { part: { call: { toolCallId: id(3) }, type: "tool" } };
    const turns = toolCallTurns([
      { blocks: [call], turnId: id(10) },
      { blocks: [call], turnId: id(11) },
    ]);
    expect(turns.get(id(3))).toBe(id(10));
  });
});

describe("PackPanelHostProvider", () => {
  it("offers no host outside the provider", () => {
    renderWithIntl(<Probe />);
    expect(screen.getByText("no host")).toBeVisible();
  });

  it("opens with a history entry so Back closes it, and returns focus to the opener", async () => {
    renderWithIntl(
      <PackPanelHostProvider turnOf={new Map([[id(3), id(10)]])}>
        <Probe />
      </PackPanelHostProvider>,
    );
    const before = history.length;
    const open = screen.getByRole("button", { name: "open" });
    open.focus();
    await press("open");
    expect(state()).toBe(`${id(1)}|matches|none|0`);
    expect(history.length).toBe(before + 1);
    expect(location.search).toContain(`pack=${id(1)}`);
    expect(screen.getByTestId("turn")).toHaveTextContent(id(10));

    await act(async () => {
      history.back();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(state()).toBe("closed");
    expect(open).toHaveFocus();
  });

  it("closes with Back when it opened the panel, so Close and Back agree", async () => {
    renderWithIntl(
      <PackPanelHostProvider turnOf={new Map()}>
        <Probe />
      </PackPanelHostProvider>,
    );
    await press("open");
    // jsdom's own back() is asynchronous and would land in the next test.
    const back = vi.spyOn(history, "back").mockImplementation(() => undefined);
    await press("close");
    expect(back).toHaveBeenCalledOnce();
  });

  it("closes a panel it did not open by removing its parameters", async () => {
    history.replaceState(
      null,
      "",
      `/chat/x?other=1&pack=${id(1)}&role=${id(2)}&call=${id(3)}`,
    );
    renderWithIntl(
      <PackPanelHostProvider turnOf={new Map()}>
        <Probe />
      </PackPanelHostProvider>,
    );
    expect(state()).toBe(`${id(1)}|matches|none|0`);
    const before = history.length;
    await press("close");
    expect(state()).toBe("closed");
    expect(location.search).toBe("?other=1");
    expect(history.length).toBe(before);
  });

  it("keeps the tab in the URL without a history entry", async () => {
    renderWithIntl(
      <PackPanelHostProvider turnOf={new Map()}>
        <Probe />
      </PackPanelHostProvider>,
    );
    await press("open");
    const before = history.length;
    await press("tab");
    expect(state()).toBe(`${id(1)}|approved|none|0`);
    expect(history.length).toBe(before);
    expect(location.search).toContain("tab=approved");
  });

  it("counts a refresh of the open pack and no other", async () => {
    renderWithIntl(
      <PackPanelHostProvider turnOf={new Map()}>
        <Probe />
      </PackPanelHostProvider>,
    );
    await press("open");
    await press("refresh");
    expect(state()).toBe(`${id(1)}|matches|none|1`);
  });
});
