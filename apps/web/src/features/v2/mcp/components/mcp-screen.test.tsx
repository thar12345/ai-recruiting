import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ShellProvider } from "../../shell/v2-shell-provider";
import type { McpFocus, McpPreviewState } from "../mcp-focus";
import { McpScreen } from "./mcp-screen";

const mcp = englishMessages.V2.Mcp;

function renderScreen(
  initialFocus: McpFocus = { companyId: "string", roleId: null },
  state: McpPreviewState = "default",
) {
  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={0}>
      <McpScreen initialFocus={initialFocus} state={state} />
    </V2ShellProvider>,
  );
}

function companyChip(name: string) {
  return screen.getByRole("button", {
    name: new RegExp(`^${name}, connector`, "u"),
  });
}

function roleChip(name: string) {
  return screen.getByRole("button", { name });
}

function connection(name: string) {
  return within(screen.getByRole("region", { name: `${name} connector` }));
}

function brain(title: string) {
  return within(screen.getByRole("region", { name: title }));
}

function pulledRows(): HTMLElement[] {
  const [, ...rows] = within(
    screen.getByRole("region", { name: mcp.pulled.title }),
  ).getAllByRole("row");

  return rows;
}

function pullButton() {
  return screen.getByRole("button", {
    name: new RegExp(`^(?:${mcp.actions.pull}|${mcp.actions.pulling})$`, "u"),
  });
}

async function advance(milliseconds = 600) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

async function finishPull() {
  fireEvent.click(pullButton());
  await advance();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(history, "replaceState");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("McpScreen company focus", () => {
  it("opens on String, Company only: connection card, Company Brain, pulled context", () => {
    renderScreen();

    expect(
      screen.getByRole("heading", { level: 1, name: mcp.title }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 2, name: "String connector" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 2, name: "Company Brain · String" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 2, name: mcp.pulled.title }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: mcp.focus.companyOnly }),
    ).toHaveAttribute("aria-pressed", "true");

    const card = connection("String");
    expect(
      card.getByText("Provena MCP server in String's Claude"),
    ).toBeVisible();
    expect(card.getByText(mcp.status.active)).toBeVisible();
    expect(card.getByText("Maya Chen, Head of Talent")).toBeVisible();
    expect(card.getByText("Sep 2, 2026")).toBeVisible();
    expect(card.getByText("Nov 25, 06:10")).toBeVisible();
    expect(card.getByText("14 this week")).toBeVisible();
    expect(
      within(
        card.getByRole("list", { name: mcp.connection.sources }),
      ).getAllByRole("listitem"),
    ).toHaveLength(4);
    expect(card.getByText("mcp.provena.example/c/string")).toBeVisible();
    expect(card.queryByText(mcp.pull.nothingNew)).not.toBeInTheDocument();
  });

  it("shows the Company Brain by section with the type and exact source of every item", () => {
    renderScreen();

    const company = brain("Company Brain · String");
    expect(
      company.getByText("Version 4 · Updated Nov 25 at 06:12"),
    ).toBeVisible();
    expect(
      company.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
    ).toEqual([
      "What they do",
      "Customers",
      "Competitors",
      "Technology",
      "Stage and funding",
      "Momentum",
      "Team",
      "Selling points",
    ]);
    const momentum = within(
      company
        .getByRole("heading", { level: 3, name: "Momentum" })
        .closest("li") as HTMLElement,
    );
    expect(
      momentum.getByText("Revenue tripled since the seed round"),
    ).toBeVisible();
    expect(momentum.getAllByText("Doc")).toHaveLength(1);
    expect(
      momentum.getByText("Org chart", { selector: "span[data-slot=v2-tag]" }),
    ).toBeVisible();
    expect(momentum.getByText("Board update, Oct 2026")).toBeVisible();
    expect(company.getAllByText(mcp.sourceType.web)).toHaveLength(2);
    expect(company.queryByText(mcp.brain.new)).not.toBeInTheDocument();
  });

  it("lists every pulled source with where it came from, when, and how many items use it", () => {
    renderScreen();

    const rows = pulledRows();
    expect(
      rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent),
    ).toEqual([
      expect.stringContaining("Company overview.pdf"),
      expect.stringContaining("Board update, Oct 2026"),
      expect.stringContaining("Org chart, Nov 2026"),
      expect.stringContaining("#eng pinned stack message"),
      expect.stringContaining("Kickoff call, 2 Sep"),
      expect.stringContaining("Benefits overview"),
    ]);
    const board = within(rows[1] as HTMLElement);
    expect(board.getByText("Google Drive · Board")).toBeVisible();
    expect(board.getByText("Document")).toBeVisible();
    expect(board.getByText("Nov 4")).toBeVisible();
    expect(board.getByText("2 items")).toBeVisible();
    expect(
      within(rows[4] as HTMLElement).getByText("Gmail · Meet recording"),
    ).toBeVisible();
    expect(
      within(rows[4] as HTMLElement).getByText("Transcript"),
    ).toBeVisible();
    expect(within(rows[4] as HTMLElement).getByText("2 items")).toBeVisible();
    expect(within(rows[0] as HTMLElement).getByText("1 item")).toBeVisible();
    expect(within(rows[2] as HTMLElement).getByText("Nov 25")).toBeVisible();
    expect(
      screen.getAllByRole("columnheader").map((header) => header.textContent),
    ).toEqual([
      mcp.pulled.source,
      mcp.pulled.type,
      mcp.pulled.pulled,
      mcp.pulled.usedInHeading,
    ]);
  });

  it("writes a summary line under each source for the phone, where three columns are hidden", () => {
    renderScreen();

    expect(
      within(pulledRows()[1] as HTMLElement).getByText(
        "Document · Nov 4 · 2 items",
      ),
    ).toBeVisible();
  });
});

describe("McpScreen role focus", () => {
  it("shows the Role Brain for the role, keeping the connection card", () => {
    renderScreen({ companyId: "string", roleId: "fe" });

    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Role Brain · Founding Engineer",
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Company Brain · String" }),
    ).not.toBeInTheDocument();
    expect(
      connection("String").getByText("Maya Chen, Head of Talent"),
    ).toBeVisible();

    const role = brain("Role Brain · Founding Engineer");
    expect(
      role.getByText("Version 3 · Updated Nov 18 from the kickoff call"),
    ).toBeVisible();
    expect(
      role.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
    ).toEqual([
      "Must-haves",
      "Nice-to-haves",
      "Anti-patterns",
      "Target companies",
      "Seniority",
      "Location",
      "Salary band",
      "Selling points",
    ]);
    expect(role.getByText("£90k–£110k base plus EMI options")).toBeVisible();
    expect(role.getByText("Comp bands 2026.xlsx")).toBeVisible();
    expect(
      role.getByText("#hiring · thread with the CTO, 3 Sep"),
    ).toBeVisible();
  });

  it("counts a source's items in the focused Brain only", () => {
    renderScreen({ companyId: "string", roleId: "fe" });

    const rows = pulledRows();
    expect(rows).toHaveLength(4);
    const kickoff = within(
      rows.find(
        (row) => within(row).queryByText("Kickoff call, 2 Sep") !== null,
      ) as HTMLElement,
    );
    expect(kickoff.getByText("6 items")).toBeVisible();
    expect(
      within(
        rows.find(
          (row) => within(row).queryByText("Founding Engineer JD") !== null,
        ) as HTMLElement,
      ).getByText("2 items"),
    ).toBeVisible();
  });

  it("keeps the address in step with the focus", () => {
    renderScreen();

    fireEvent.click(roleChip("Founding Engineer"));
    expect(history.replaceState).toHaveBeenLastCalledWith(
      null,
      "",
      "/v2/mcp?company=string&role=fe",
    );

    fireEvent.click(companyChip("Northwind"));
    expect(history.replaceState).toHaveBeenLastCalledWith(
      null,
      "",
      "/v2/mcp?company=northwind",
    );
  });

  it("resets the role to Company only when the company changes", () => {
    renderScreen({ companyId: "string", roleId: "fe" });

    fireEvent.click(companyChip("Lumen"));

    expect(
      screen.getByRole("button", { name: mcp.focus.companyOnly }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("heading", { level: 2, name: "Company Brain · Lumen" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Founding Engineer" }),
    ).toBeNull();
  });
});

describe("McpScreen pulling", () => {
  it("disables Pull fresh context and reads Pulling… while the request runs", async () => {
    renderScreen({ companyId: "string", roleId: "fe" });

    fireEvent.click(pullButton());

    const button = pullButton();
    expect(button).toHaveTextContent(mcp.actions.pulling);
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByText("Asking String's assistant for fresh context…"),
    ).toBeInTheDocument();

    await advance(599);
    expect(pullButton()).toHaveTextContent(mcp.actions.pulling);
    await advance(1);
    expect(pullButton()).toHaveTextContent(mcp.actions.pull);
  });

  it("starts one pull at a time", async () => {
    renderScreen({ companyId: "string", roleId: "fe" });

    fireEvent.click(pullButton());
    fireEvent.click(pullButton());
    await advance();

    expect(
      brain("Role Brain · Founding Engineer").getByText(
        "Version 4 · Updated just now",
      ),
    ).toBeVisible();
    expect(pulledRows()).toHaveLength(5);
  });

  it("says what came back, tops the table with the new source and tags the new item", async () => {
    renderScreen({ companyId: "string", roleId: "fe" });

    pullButton().focus();
    await finishPull();

    expect(connection("String").getByRole("status")).toHaveTextContent(
      "Pulled just now. 1 new source, added to the Role Brain as a new version.",
    );
    expect(connection("String").getByText("Just now")).toBeVisible();
    const role = brain("Role Brain · Founding Engineer");
    expect(role.getByText("Version 4 · Updated just now")).toBeVisible();
    const niceToHaves = within(
      role
        .getByRole("heading", { level: 3, name: "Nice-to-haves" })
        .closest("li") as HTMLElement,
    );
    expect(
      niceToHaves.getByText("Experience building workflow or agent tooling"),
    ).toBeVisible();
    expect(
      niceToHaves.getByText("#hiring · thread with the CTO, 27 Nov"),
    ).toBeVisible();
    expect(niceToHaves.getAllByText(mcp.brain.new)).toHaveLength(1);
    expect(role.getAllByText(mcp.brain.new)).toHaveLength(1);

    const rows = pulledRows();
    expect(rows).toHaveLength(5);
    const first = within(rows[0] as HTMLElement);
    expect(
      first.getByText("#hiring thread with the CTO, 27 Nov"),
    ).toBeVisible();
    expect(first.getByText("Slack thread")).toBeVisible();
    expect(first.getByText("Just now", { selector: "td" })).toBeVisible();
    expect(first.getByText("1 item")).toBeVisible();
  });

  it("keeps keyboard focus on the button through the pull", async () => {
    renderScreen({ companyId: "string", roleId: "fe" });

    const button = pullButton();
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveFocus();
    await advance();

    expect(pullButton()).toHaveFocus();
    expect(pullButton()).toHaveTextContent(mcp.actions.pull);
  });

  it("moves the Company Brain to a new version when you switch back to Company only", async () => {
    renderScreen({ companyId: "string", roleId: "fe" });
    await finishPull();

    fireEvent.click(
      screen.getByRole("button", { name: mcp.focus.companyOnly }),
    );

    const company = brain("Company Brain · String");
    expect(company.getByText("Version 5 · Updated just now")).toBeVisible();
    expect(
      company.getByText(
        "Signed two enterprise logistics customers in November",
      ),
    ).toBeVisible();
    expect(company.getAllByText(mcp.brain.new)).toHaveLength(1);
    expect(company.getByText("#announcements · 27 Nov")).toBeVisible();
    expect(connection("String").getByRole("status")).toHaveTextContent(
      "Pulled just now. 1 new source, added to the Company Brain as a new version.",
    );
    const rows = pulledRows();
    expect(rows).toHaveLength(7);
    expect(
      within(rows[0] as HTMLElement).getByText("#announcements, 27 Nov"),
    ).toBeVisible();
  });

  it("applies the result to the company that started the pull, whatever is in focus", async () => {
    renderScreen();

    fireEvent.click(pullButton());
    fireEvent.click(companyChip("Northwind"));
    expect(pullButton()).toHaveAttribute("aria-disabled", "true");
    expect(pullButton()).toHaveTextContent(mcp.actions.pull);
    await advance();
    expect(connection("Northwind").getByRole("status")).toBeEmptyDOMElement();
    expect(
      brain("Company Brain · Northwind").getByText(
        /^Version 2 · Updated today at/u,
      ),
    ).toBeVisible();

    fireEvent.click(companyChip("String"));
    expect(
      brain("Company Brain · String").getByText("Version 5 · Updated just now"),
    ).toBeVisible();
  });

  it("says a second pull brought back nothing new, and keeps the versions", async () => {
    renderScreen({ companyId: "string", roleId: "fe" });
    await finishPull();
    await finishPull();

    expect(connection("String").getByRole("status")).toHaveTextContent(
      mcp.pull.nothingNew,
    );
    expect(
      brain("Role Brain · Founding Engineer").getByText(
        "Version 4 · Updated just now",
      ),
    ).toBeVisible();
    expect(pulledRows()).toHaveLength(5);
  });

  it("brings back nothing new for Northwind, which is active in ChatGPT", async () => {
    renderScreen({ companyId: "northwind", roleId: null });

    expect(
      connection("Northwind").getByText(
        "Provena MCP server in Northwind's ChatGPT",
      ),
    ).toBeVisible();
    expect(
      connection("Northwind").getByText("Leo Park, VP Sales"),
    ).toBeVisible();
    expect(connection("Northwind").getByText("Today, 05:48")).toBeVisible();
    expect(connection("Northwind").getByText("6 this week")).toBeVisible();
    expect(pulledRows()).toHaveLength(2);

    await finishPull();

    expect(connection("Northwind").getByRole("status")).toHaveTextContent(
      mcp.pull.nothingNew,
    );
    expect(connection("Northwind").getByText("Just now")).toBeVisible();
  });

  it("says when the new context went into another Brain", async () => {
    renderScreen({ companyId: "string", roleId: "pe" });
    await finishPull();

    expect(connection("String").getByRole("status")).toHaveTextContent(
      mcp.pull.addedElsewhere,
    );
    expect(
      brain("Role Brain · Product Engineer").getByText(
        "Version 2 · Updated Nov 12",
      ),
    ).toBeVisible();
  });

  it("shows the failure from ?state=pull-fails, adds nothing and lets you try again", async () => {
    renderScreen({ companyId: "string", roleId: "fe" }, "pull-fails");

    pullButton().focus();
    await finishPull();

    expect(connection("String").getByRole("status")).toHaveTextContent(
      mcp.pull.failed,
    );
    expect(pullButton()).toHaveAttribute("aria-disabled", "false");
    expect(pullButton()).toHaveTextContent(mcp.actions.pull);
    expect(pullButton()).toHaveFocus();
    expect(
      brain("Role Brain · Founding Engineer").getByText(
        "Version 3 · Updated Nov 18 from the kickoff call",
      ),
    ).toBeVisible();
    expect(pulledRows()).toHaveLength(4);
    expect(screen.queryByText(mcp.brain.new)).not.toBeInTheDocument();

    fireEvent.click(pullButton());
    expect(pullButton()).toHaveTextContent(mcp.actions.pulling);
    await advance();
    expect(connection("String").getByRole("status")).toHaveTextContent(
      mcp.pull.failed,
    );
  });

  it("keeps the preview state in the address when the focus changes", () => {
    renderScreen({ companyId: "string", roleId: null }, "pull-fails");

    fireEvent.click(roleChip("Founding Engineer"));

    expect(history.replaceState).toHaveBeenLastCalledWith(
      null,
      "",
      "/v2/mcp?company=string&role=fe&state=pull-fails",
    );
  });
});

describe("McpScreen inactive connector", () => {
  it("warns that access was removed, replaces Pull and still shows the last context", () => {
    renderScreen({ companyId: "lumen", roleId: null });

    const card = connection("Lumen");
    expect(card.getByText(mcp.status.inactive)).toBeVisible();
    expect(
      card.getByText(
        "Access was removed in Claude on Nov 21. Showing the context pulled before then.",
      ),
    ).toBeVisible();
    expect(card.getByText("Mira Hale, VP Product")).toBeVisible();
    expect(card.getByText("Nov 20, 11:03")).toBeVisible();
    expect(card.getByText("None since Nov 21")).toBeVisible();
    expect(
      card.getByRole("button", { name: "Ask Lumen to reconnect" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: mcp.actions.pull }),
    ).not.toBeInTheDocument();
    expect(card.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      brain("Company Brain · Lumen").getByText(
        "Version 6 · Last updated Nov 20 at 11:05",
      ),
    ).toBeVisible();
    expect(pulledRows()).toHaveLength(3);
    expect(
      screen.getByRole("button", { name: "Lumen, connector inactive" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the Role Brain of an inactive connector", () => {
    renderScreen({ companyId: "lumen", roleId: "hod" });

    expect(
      brain("Role Brain · Head of Design").getByText(
        "Version 2 · Last updated Nov 20",
      ),
    ).toBeVisible();
    expect(
      brain("Role Brain · Head of Design").getByText("Remote within the EU"),
    ).toBeVisible();
    expect(pulledRows()).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: "Ask Lumen to reconnect" }),
    ).toBeVisible();
  });

  it("confirms Ask Lumen to reconnect with a toast and a note on the card", async () => {
    renderScreen({ companyId: "lumen", roleId: null });
    const ask = screen.getByRole("button", { name: "Ask Lumen to reconnect" });

    ask.focus();
    fireEvent.click(ask);

    const sending = screen.getByRole("button", { name: mcp.actions.sending });
    expect(sending).toHaveAttribute("aria-disabled", "true");
    expect(sending).toHaveFocus();
    expect(
      connection("Lumen").queryByText(mcp.connection.reconnectAsked),
    ).toBeNull();

    await advance();

    expect(screen.getByText("Asked Lumen to reconnect.")).toBeVisible();
    expect(
      connection("Lumen").getByText(mcp.connection.reconnectAsked),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Ask Lumen to reconnect" }),
    ).toHaveFocus();
  });
});

describe("McpScreen not connected", () => {
  it("shows the invite, the connector URL and an empty state instead of a Brain", () => {
    renderScreen({ companyId: "harbor", roleId: null });

    const card = connection("Harbor");
    expect(card.getByText(mcp.status.notConnected)).toBeVisible();
    expect(
      card.getByText("Waiting for Harbor to add Provena to their assistant"),
    ).toBeVisible();
    expect(card.getByText("Sent Nov 26 to ops@harbor.example")).toBeVisible();
    expect(card.getByText("mcp.provena.example/c/harbor")).toBeVisible();
    expect(
      card.getByRole("button", { name: mcp.actions.resend }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: mcp.actions.pull }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Harbor hasn't connected yet, so there's no context to show. The Company Brain is built from the first pull.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("region", { name: mcp.pulled.title })).toBeNull();
    expect(screen.queryByRole("heading", { name: /Brain/u })).toBeNull();
    const roles = within(
      screen.getByRole("group", {
        name: englishMessages.V2.Kit.focusChips.role,
      }),
    );
    expect(
      roles.getByText(englishMessages.V2.Kit.focusChips.noRoles),
    ).toBeVisible();
  });

  it("confirms Resend invite with a toast and a note, and keeps focus on the button", async () => {
    renderScreen({ companyId: "harbor", roleId: null });
    const resend = screen.getByRole("button", { name: mcp.actions.resend });

    resend.focus();
    fireEvent.click(resend);
    expect(
      screen.getByRole("button", { name: mcp.actions.sending }),
    ).toHaveAttribute("aria-disabled", "true");
    await advance();

    expect(screen.getByText("Invite resent to Harbor.")).toBeVisible();
    expect(
      connection("Harbor").getByText("Resent Nov 27 to ops@harbor.example"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: mcp.actions.resend }),
    ).toHaveFocus();
  });

  it("leaves the pending request alone when you move to another company", async () => {
    renderScreen({ companyId: "harbor", roleId: null });

    fireEvent.click(screen.getByRole("button", { name: mcp.actions.resend }));
    fireEvent.click(companyChip("Lumen"));

    expect(
      screen.getByRole("button", { name: "Ask Lumen to reconnect" }),
    ).not.toHaveAttribute("aria-disabled", "true");
    await advance();
  });
});

describe("McpScreen copy connector URL", () => {
  it("copies the URL to the clipboard and says so in a toast", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    renderScreen();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: mcp.actions.copyUrl }),
      );
    });

    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      "mcp.provena.example/c/string",
    );
    expect(screen.getByText(mcp.toast.copied)).toBeVisible();
  });

  it("says the copy failed when the browser refuses it", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    renderScreen({ companyId: "northwind", roleId: null });

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: mcp.actions.copyUrl }),
      );
    });

    expect(screen.getByText(mcp.toast.copyFailed)).toBeVisible();
  });

  it("says the copy failed when there is no clipboard", async () => {
    renderScreen({ companyId: "harbor", roleId: null });

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: mcp.actions.copyUrl }),
      );
    });

    expect(screen.getByText(mcp.toast.copyFailed)).toBeVisible();
  });
});
