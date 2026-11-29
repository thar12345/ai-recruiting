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

describe("HomeScreen with the default sample data", () => {
  it("shows the four counts with their detail and links", () => {
    renderHome("default");

    const candidates = card(copy.cards.candidates.label);
    expect(candidates.getByText("24")).toBeInTheDocument();
    expect(
      candidates.getByText("14 strong · 7 maybe · 3 second looks"),
    ).toBeInTheDocument();
    expect(
      candidates.getByRole("link", { name: copy.cards.candidates.action }),
    ).toHaveAttribute("href", "/v2/sourcing?view=queue");

    const held = card(copy.cards.held.label);
    expect(held.getByText("2")).toBeInTheDocument();
    expect(
      held.getByRole("link", { name: copy.cards.held.action }),
    ).toHaveAttribute("href", "/v2/triage?view=held");

    const decisions = card(copy.cards.decisions.label);
    expect(decisions.getByText("3")).toBeInTheDocument();
    expect(decisions.getByText("1 past its chase date")).toBeInTheDocument();
    expect(
      decisions.getByRole("link", { name: copy.cards.decisions.action }),
    ).toHaveAttribute("href", "/v2/candidates");

    const approvals = card(copy.cards.approvals.label);
    expect(approvals.getByText("3")).toBeInTheDocument();
    expect(
      approvals.getByText(
        "1 outreach template · 1 held message · 1 brief change",
      ),
    ).toBeInTheDocument();
    expect(
      approvals.getByRole("link", { name: copy.cards.approvals.action }),
    ).toHaveAttribute("href", "/v2/outreach");
  });

  it("follows the held-reply count in the shell and drops the link at zero", () => {
    renderHome("default", 5);

    const held = card(copy.cards.held.label);
    expect(held.getByText("5")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "set held" }));

    const cleared = card(copy.cards.held.label);
    expect(cleared.getByText("0")).toBeInTheDocument();
    expect(cleared.queryByRole("link")).not.toBeInTheDocument();
    expect(cleared.queryByText(copy.cards.held.detail)).not.toBeInTheDocument();
  });

  it("lists the active roles with stage, approvals and next step", () => {
    renderHome("default");

    const region = screen.getByRole("region", { name: copy.roles.title });
    expect(within(region).getAllByRole("row")).toHaveLength(4);
    expect(within(region).getByText("Founding Engineer")).toBeInTheDocument();
    expect(within(region).getByText("Round 3 · sourcing")).toBeInTheDocument();
    expect(within(region).getByText("Round 1 · outreach")).toBeInTheDocument();
    expect(within(region).getByText("Interviewing")).toBeInTheDocument();
    expect(within(region).getByText("Review 9 candidates")).toBeInTheDocument();
    expect(within(region).getByText("2 of 3")).toBeInTheDocument();
    expect(within(region).getByText(copy.roles.progress.reached)).toBeVisible();
    expect(
      within(region).getByRole("link", { name: copy.roles.allRoles }),
    ).toHaveAttribute("href", "/v2/clients");
    expect(
      within(region).getByRole("region", { name: copy.roles.scrollLabel }),
    ).toHaveAttribute("tabindex", "0");
  });

  it("exposes each role's approvals against its target", () => {
    renderHome("default");

    const bar = screen.getByRole("progressbar", {
      name: "Founding Engineer: 2 of 3 approvals this week",
    });
    expect(bar).toHaveAttribute("aria-valuenow", "2");
    expect(bar).toHaveAttribute("aria-valuemax", "3");
    expect(
      screen.getByRole("progressbar", {
        name: "Head of Design: 3 of 3 approvals this week",
      }),
    ).toHaveAttribute("aria-valuenow", "3");
  });

  it("lists what is due today and spells out the overdue item in text", () => {
    renderHome("default");

    const region = screen.getByRole("region", { name: copy.due.title });
    expect(within(region).getAllByRole("listitem")).toHaveLength(4);
    expect(within(region).getByText(copy.due.overdue)).toBeInTheDocument();
    expect(
      within(region).getByText("Founding Engineer · String · 4 business days"),
    ).toBeInTheDocument();
    expect(
      within(region).getByText(
        "Head of Design · Lumen · intro sent 3 days ago",
      ),
    ).toBeInTheDocument();
    expect(
      within(region).getByText(
        "Founding Engineer · backed by 6 of your decisions",
      ),
    ).toBeInTheDocument();
    expect(
      within(region).getByText("Round 4 ready to start"),
    ).toBeInTheDocument();
    expect(
      within(region).getByText("Founding Engineer · 80% of round 3 reviewed"),
    ).toBeInTheDocument();
  });

  it("has one level-one heading", () => {
    renderHome("default");

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

describe("HomeScreen with ?state=empty", () => {
  it("shows zero with no detail and no link on every card", () => {
    renderHome("empty");

    for (const label of [
      copy.cards.candidates.label,
      copy.cards.held.label,
      copy.cards.decisions.label,
      copy.cards.approvals.label,
    ]) {
      const scoped = card(label);
      expect(scoped.getByText("0")).toBeInTheDocument();
      expect(scoped.queryByRole("link")).not.toBeInTheDocument();
    }
    expect(screen.getByText(copy.roles.empty)).toBeInTheDocument();
    expect(screen.getByText(copy.due.empty)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: copy.roles.allRoles }),
    ).toBeInTheDocument();
  });
});

describe("HomeScreen with ?state=loading", () => {
  it("keeps the title, marks every section busy and shows no figure", () => {
    const { container } = renderHome("loading");

    expect(
      screen.getByRole("heading", { level: 1, name: copy.title }),
    ).toBeInTheDocument();
    expect(container.querySelectorAll('[aria-busy="true"]')).toHaveLength(6);
    expect(screen.getAllByText(copy.status.loading)).toHaveLength(6);
    expect(screen.queryByText("24")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.getByText(copy.cards.candidates.label)).toBeInTheDocument();
  });
});

describe("HomeScreen with ?state=error", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("fails the Client decisions card and Due today but not the rest", () => {
    renderHome("error");

    const decisions = card(copy.cards.decisions.label);
    expect(decisions.getByRole("alert")).toHaveTextContent(copy.status.error);
    expect(decisions.queryByText("3")).not.toBeInTheDocument();
    expect(
      decisions.getByRole("button", {
        name: "Try again: Client decisions",
      }),
    ).toBeInTheDocument();

    const due = screen.getByRole("region", { name: copy.due.title });
    expect(within(due).getByRole("alert")).toHaveTextContent(copy.status.error);
    expect(within(due).queryByRole("list")).not.toBeInTheDocument();

    expect(
      card(copy.cards.candidates.label).getByText("24"),
    ).toBeInTheDocument();
    expect(card(copy.cards.approvals.label).getByText("3")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(4);
  });

  it("retries one section at a time and moves focus to the restored card", async () => {
    renderHome("error");

    fireEvent.click(
      screen.getByRole("button", { name: "Try again: Client decisions" }),
    );

    expect(screen.getAllByText(copy.status.loading)).toHaveLength(1);
    expect(
      screen.getByRole("region", { name: copy.due.title }),
    ).toHaveTextContent(copy.status.error);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    const decisions = card(copy.cards.decisions.label);
    expect(decisions.getByText("3")).toBeInTheDocument();
    expect(document.activeElement).toBe(
      screen
        .getByText(copy.cards.decisions.label)
        .closest('[data-slot="v2-card"]')?.parentElement,
    );
  });

  it("restores Due today and focuses its section", async () => {
    renderHome("error");

    fireEvent.click(
      screen.getByRole("button", { name: "Try again: Due today" }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    const due = screen.getByRole("region", { name: copy.due.title });
    expect(within(due).getAllByRole("listitem")).toHaveLength(4);
    expect(document.activeElement).toBe(due.parentElement);
  });
});
