import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { useV2Shell, V2ShellProvider } from "../../shell/v2-shell-provider";
import type { HomeScenario } from "../home-scenario";
import { HomeScreen } from "./home-screen";

const copy = englishMessages.V2.Home;

function SetHeld({ count }: Readonly<{ count: number }>) {
  const { setHeldReplyCount } = useV2Shell();

  return (
    <button type="button" onClick={() => setHeldReplyCount(count)}>
      set held
    </button>
  );
}

function renderHome(scenario: HomeScenario, heldCount = 2) {
  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={heldCount}>
      <SetHeld count={0} />
      <HomeScreen scenario={scenario} />
    </V2ShellProvider>,
  );
}

function card(label: string) {
  const labelElement = screen.getByText(label);
  const container = labelElement.closest('[data-slot="v2-card"]');
  if (!(container instanceof HTMLElement)) throw new Error(label);

  return within(container);
}

function list(title: string) {
  return screen.getByRole("region", { name: title });
}

describe("HomeScreen with the default sample data", () => {
  it("shows exactly the two count cards and the two lists", () => {
    renderHome("default");

    expect(
      within(
        screen.getByRole("region", { name: copy.cards.label }),
      ).getAllByText(/to review$/u),
    ).toHaveLength(2);
    expect(screen.getAllByRole("region")).toHaveLength(3);
    for (const removed of ["Client decisions", "Approvals", "Active roles"]) {
      expect(screen.queryByText(removed)).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("shows the candidates to review from the Sourcing queues", () => {
    renderHome("default");

    const candidates = card(copy.cards.candidates.label);
    expect(candidates.getByText("7")).toBeInTheDocument();
    expect(
      candidates.getByText("3 strong · 2 maybe · 2 second looks"),
    ).toBeInTheDocument();
    expect(
      candidates.getByRole("link", { name: copy.cards.candidates.action }),
    ).toHaveAttribute("href", "/v2/sourcing?view=queue");
  });

  it("shows held replies and held outreach together and opens Triage", () => {
    renderHome("default");

    const messages = card(copy.cards.messages.label);
    expect(messages.getByText("3")).toBeInTheDocument();
    expect(
      messages.getByText("2 held replies · 1 held outreach email"),
    ).toBeInTheDocument();
    expect(
      messages.getByRole("link", { name: copy.cards.messages.action }),
    ).toHaveAttribute("href", "/v2/triage?view=held");
  });

  it("follows the held-reply count in the shell and drops that part at zero", () => {
    renderHome("default", 5);

    const messages = card(copy.cards.messages.label);
    expect(messages.getByText("6")).toBeInTheDocument();
    expect(
      messages.getByText("5 held replies · 1 held outreach email"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "set held" }));

    const cleared = card(copy.cards.messages.label);
    expect(cleared.getByText("1")).toBeInTheDocument();
    expect(cleared.getByText("1 held outreach email")).toBeInTheDocument();
    expect(cleared.getByRole("link")).toBeInTheDocument();
  });

  it("lists the dated tasks, overdue first, each tagged in text and linked", () => {
    renderHome("default");

    const region = list(copy.due.title);
    const rows = within(region).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    expect(within(region).getByText("4 tasks")).toBeInTheDocument();
    expect(rows.map((row) => row.textContent)).toEqual([
      "OverdueChase client decisionFounding Engineer · String · 4 business days",
      "TodayApprove outreach templateSenior Account Executive · Northwind · drafted yesterday",
      "TodayChase interview bookingHead of Design · Lumen · intro sent 3 days ago",
      "TodayReview brief changeFounding Engineer · backed by 6 of your decisions",
    ]);
    expect(
      within(region)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/v2/candidates?company=string&role=fe",
      "/v2/outreach?company=northwind&role=ae",
      "/v2/candidates?company=lumen&role=hod",
      "/v2/sourcing?company=string&role=fe&view=learnings",
    ]);
  });

  it("lists the alerts, errors first, each tagged in text and linked", () => {
    renderHome("default");

    const region = list(copy.attention.title);
    const rows = within(region).getAllByRole("listitem");
    expect(rows).toHaveLength(5);
    expect(within(region).getByText("5 alerts")).toBeInTheDocument();
    expect(rows.map((row) => row.textContent)).toEqual([
      "ErrorLumen connector disconnectedAccess was removed in Claude on Nov 21",
      "ErrorContact enrichment failedOliver Grant · the provider timed out, nothing was charged",
      "WarningSourcing pausedProduct Engineer · String · approvals stayed low for 2 rounds",
      "WarningBounce rate risingNorthwind mailbox · sends slowed until it recovers",
      "InfoNew signal: Quillpay layoffsOpenness 30 → 60 · moves up the Founding Engineer target list",
    ]);
    expect(
      within(region)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/v2/mcp?company=lumen",
      "/v2/candidates?company=string&role=fe",
      "/v2/sourcing?company=string&role=pe",
      "/v2/settings?view=sending",
      "/v2/sourcing?company=string&role=fe&view=targets",
    ]);
  });

  it("names each row link by its tag, title and detail", () => {
    renderHome("default");

    expect(
      screen.getByRole("link", {
        name: /^Overdue\s*Chase client decision\s*Founding Engineer/u,
      }),
    ).toBeInTheDocument();
  });

  it("keeps tasks out of Needs attention and alerts out of Due today", () => {
    renderHome("default");

    const due = within(list(copy.due.title));
    const attention = within(list(copy.attention.title));
    expect(due.queryByText(copy.attention.tags.error)).not.toBeInTheDocument();
    expect(due.queryByText("Sourcing paused")).not.toBeInTheDocument();
    expect(
      attention.queryByText(copy.due.tags.overdue),
    ).not.toBeInTheDocument();
    expect(attention.queryByText(copy.due.tags.today)).not.toBeInTheDocument();
    expect(
      attention.queryByText("Chase client decision"),
    ).not.toBeInTheDocument();
  });

  it("has one level-one heading", () => {
    renderHome("default");

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

describe("HomeScreen with ?state=empty", () => {
  it("shows zero with no detail and no link on both cards", () => {
    renderHome("empty");

    for (const label of [
      copy.cards.candidates.label,
      copy.cards.messages.label,
    ]) {
      const scoped = card(label);
      expect(scoped.getByText("0")).toBeInTheDocument();
      expect(scoped.queryByRole("link")).not.toBeInTheDocument();
    }
  });

  it("says nothing is due and nothing needs attention, with no header count", () => {
    renderHome("empty");

    expect(screen.getByText(copy.due.empty)).toBeInTheDocument();
    expect(screen.getByText(copy.attention.empty)).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/\d+ (?:tasks?|alerts?)$/u),
    ).not.toBeInTheDocument();
  });
});

describe("HomeScreen with ?state=loading", () => {
  it("keeps the title, marks all four sections busy and shows no figure", () => {
    const { container } = renderHome("loading");

    expect(
      screen.getByRole("heading", { level: 1, name: copy.title }),
    ).toBeInTheDocument();
    expect(container.querySelectorAll('[aria-busy="true"]')).toHaveLength(4);
    expect(screen.getAllByText(copy.status.loading)).toHaveLength(4);
    expect(screen.queryByText("7")).not.toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.getByText(copy.cards.candidates.label)).toBeInTheDocument();
    expect(screen.getByText(copy.cards.messages.label)).toBeInTheDocument();
  });
});

describe("HomeScreen with ?state=error", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("fails both lists but not the counts", () => {
    renderHome("error");

    for (const title of [copy.due.title, copy.attention.title]) {
      const region = within(list(title));
      expect(region.getByRole("alert")).toHaveTextContent(copy.status.error);
      expect(region.queryByRole("list")).not.toBeInTheDocument();
      expect(
        region.getByRole("button", { name: `Try again: ${title}` }),
      ).toBeInTheDocument();
    }
    expect(
      card(copy.cards.candidates.label).getByText("7"),
    ).toBeInTheDocument();
    expect(card(copy.cards.messages.label).getByText("3")).toBeInTheDocument();
  });

  it("retries one list at a time and moves focus to the restored list", async () => {
    renderHome("error");

    fireEvent.click(
      screen.getByRole("button", { name: "Try again: Needs attention" }),
    );

    expect(screen.getAllByText(copy.status.loading)).toHaveLength(1);
    expect(list(copy.due.title)).toHaveTextContent(copy.status.error);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    const attention = list(copy.attention.title);
    expect(within(attention).getAllByRole("listitem")).toHaveLength(5);
    expect(list(copy.due.title)).toHaveTextContent(copy.status.error);
    expect(document.activeElement).toBe(attention.parentElement);
  });

  it("restores Due today and focuses its list", async () => {
    renderHome("error");

    fireEvent.click(
      screen.getByRole("button", { name: "Try again: Due today" }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    const due = list(copy.due.title);
    expect(within(due).getAllByRole("listitem")).toHaveLength(4);
    expect(document.activeElement).toBe(due.parentElement);
  });
});
