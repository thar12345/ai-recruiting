import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  sampleDatabase,
  type SampleDatabase,
  type SampleRefreshScenario,
} from "../../sample-data/database";
import { V2ShellProvider } from "../../shell/v2-shell-provider";
import type { DatabaseView } from "../database-queries";
import { DatabaseScreen } from "./database-screen";

const database = englishMessages.V2.Database;

function renderScreen(
  options: {
    dataset?: SampleDatabase;
    initialView?: DatabaseView;
    refreshScenario?: SampleRefreshScenario;
  } = {},
) {
  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={0}>
      <DatabaseScreen
        initialView={options.initialView ?? "companies"}
        {...(options.dataset === undefined ? {} : { dataset: options.dataset })}
        {...(options.refreshScenario === undefined
          ? {}
          : { refreshScenario: options.refreshScenario })}
      />
    </V2ShellProvider>,
  );
}

function tableButton(name: RegExp) {
  return within(
    screen.getByRole("navigation", { name: database.tables.label }),
  ).getByRole("button", { name });
}

function bodyRows(): HTMLElement[] {
  const [, ...rows] = within(
    screen.getByRole("region", { name: "Companies" }),
  ).getAllByRole("row");

  return rows;
}

function refreshButton() {
  return screen.getByRole("button", {
    name: new RegExp(`${database.refresh.button}|${database.refresh.running}`),
  });
}

async function finishRefresh() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(600);
  });
}

function updates() {
  return screen.getByRole("region", { name: database.updates.title });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("DatabaseScreen", () => {
  it("opens on Companies with one heading, nine rows and the thirteen updates", () => {
    renderScreen();

    expect(
      screen.getAllByRole("heading", { level: 1, name: database.title }),
    ).toHaveLength(1);
    expect(tableButton(/Companies/u)).toHaveAttribute("aria-pressed", "true");
    expect(bodyRows()).toHaveLength(9);
    expect(
      within(updates()).getByRole("list", { name: database.updates.listLabel })
        .children,
    ).toHaveLength(13);
    expect(
      within(updates()).getByRole("list", {
        name: database.updates.summaryLabel,
      }).children,
    ).toHaveLength(7);
    expect(screen.getByText("Quillpay", { selector: "button" })).toBeVisible();
  });

  it("switches tables with their query line, row count and pressed state", () => {
    renderScreen();

    fireEvent.click(tableButton(/Signals/u));

    expect(tableButton(/Signals/u)).toHaveAttribute("aria-pressed", "true");
    expect(tableButton(/Companies/u)).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByText(
        "SELECT * FROM market_signals WHERE is_live ORDER BY occurred_on DESC;",
      ),
    ).toBeVisible();
    expect(screen.getByText("8 rows")).toBeVisible();

    fireEvent.click(tableButton(/People/u));
    expect(screen.getByText(database.people.noSignalsTag)).toBeVisible();
    expect(screen.getByText("8 rows")).toBeVisible();
  });

  it("opens on the table named by initialView", () => {
    renderScreen({ initialView: "runs" });

    expect(tableButton(/Refresh runs/u)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("5 rows")).toBeVisible();
    expect(screen.getByText("Stopped at the daily cap")).toBeVisible();
  });

  it("runs a refresh to its finished state and updates every table", async () => {
    renderScreen();
    expect(
      screen.getByText("Uses today's $50 spend cap. $18.60 left."),
    ).toBeVisible();

    fireEvent.click(refreshButton());

    expect(refreshButton()).toBeDisabled();
    expect(refreshButton()).toHaveTextContent(database.refresh.running);
    expect(
      screen.getByText(
        "Checking 8 tracked companies and running news research…",
      ),
    ).toBeVisible();

    await finishRefresh();

    expect(refreshButton()).toBeEnabled();
    expect(
      screen.getByText("Refresh finished. $14.40 of today's cap left."),
    ).toBeVisible();
    expect(screen.getByText(database.refresh.toast)).toBeVisible();
    expect(screen.getByText(database.refresh.justNow)).toBeVisible();
    expect(
      within(updates()).getByRole("list", { name: database.updates.listLabel })
        .children,
    ).toHaveLength(3);
    expect(screen.getByText(database.updates.fromManual)).toBeVisible();
    expect(tableButton(/Signals/u)).toHaveTextContent("9");
    expect(tableButton(/Refresh runs/u)).toHaveTextContent("6");

    fireEvent.click(tableButton(/Refresh runs/u));
    expect(screen.getByText("6 rows")).toBeVisible();
    expect(screen.getByText("Nov 27, 2026 · just now")).toBeVisible();
    expect(screen.getAllByText("Manual · Your Name")).toHaveLength(2);
  });

  it("re-sorts Juniper Health after the first refresh", async () => {
    renderScreen();
    fireEvent.click(refreshButton());
    await finishRefresh();

    const names = bodyRows().map(
      (row) => within(row).getAllByRole("cell")[0]?.textContent,
    );

    expect(names.indexOf("Juniper Health")).toBe(3);
    expect(
      within(bodyRows()[5] as HTMLElement).getAllByRole("cell")[5],
    ).toHaveTextContent("20");
  });

  it("shows an empty update for a later refresh and stops at the cap", async () => {
    renderScreen();

    for (let run = 0; run < 4; run += 1) {
      fireEvent.click(refreshButton());
      await finishRefresh();
    }

    expect(screen.getByText(database.updates.emptyTitle)).toBeVisible();
    expect(refreshButton()).toBeDisabled();
    expect(
      screen.getByText(
        "Only $1.80 of today's cap is left, less than a refresh needs. The next scheduled refresh runs tomorrow at 06:00 UTC.",
      ),
    ).toBeVisible();
  });

  it("reports a failed refresh and leaves the data and the cap unchanged", async () => {
    renderScreen({ refreshScenario: "fails" });

    fireEvent.click(refreshButton());
    await finishRefresh();

    expect(screen.getByText(database.refresh.statusFailed)).toBeVisible();
    expect(refreshButton()).toBeEnabled();
    expect(tableButton(/Refresh runs/u)).toHaveTextContent("5");
    expect(tableButton(/Signals/u)).toHaveTextContent("8");
    expect(
      within(updates()).getByRole("list", { name: database.updates.listLabel })
        .children,
    ).toHaveLength(13);
  });

  it("starts disabled while a scheduled refresh is running", () => {
    renderScreen({ refreshScenario: "scheduledRunning" });

    expect(refreshButton()).toBeDisabled();
    expect(
      screen.getByText(database.refresh.statusScheduledRunning),
    ).toBeVisible();

    fireEvent.click(refreshButton());
    expect(tableButton(/Refresh runs/u)).toHaveTextContent("5");
  });

  it("never gives People a signal or openness column", async () => {
    renderScreen({ initialView: "people" });
    fireEvent.click(refreshButton());
    await finishRefresh();

    const headers = screen
      .getAllByRole("columnheader")
      .map((header) => header.textContent);

    expect(headers).toEqual([
      "Name",
      "Current title",
      "Company",
      "Location",
      "Source",
      "First found",
      "Found for",
      "Furthest stage",
    ]);
    expect(screen.getByText("8 rows")).toBeVisible();
  });

  it("shows an empty state for a table with no rows", () => {
    renderScreen({
      dataset: { ...sampleDatabase, signals: [] },
      initialView: "signals",
    });

    expect(screen.getByText(database.empty.title)).toBeVisible();
  });
});

describe("the company detail", () => {
  function openCompany(name: string) {
    fireEvent.click(screen.getByRole("button", { name }));
  }

  function detail(name: string) {
    return screen.getByRole("region", { name });
  }

  it("opens below the table with its facts, signals and history, and focuses its heading", () => {
    renderScreen();
    openCompany("Quillpay");

    const region = detail("Quillpay");
    expect(
      within(region).getByRole("heading", { level: 2, name: "Quillpay" }),
    ).toHaveFocus();
    expect(screen.getByRole("button", { name: "Quillpay" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(
      within(region).getByText(
        "SELECT * FROM market_companies WHERE name = 'Quillpay';",
      ),
    ).toBeVisible();
    const facts = within(region).getAllByRole("term");
    expect(facts.map((fact) => fact.textContent)).toEqual([
      "Headcount",
      "Change over 6 months",
      "Last round",
      "Total raised",
      "Openness",
      "Status",
      "Last checked",
      "Live signals",
    ]);
    expect(within(region).getByText("Layoffs · High")).toBeVisible();
    expect(
      within(region).getByText("Signal gained: Headcount shrinking (high)"),
    ).toBeVisible();
  });

  it("says a company has no live signals", () => {
    renderScreen();
    openCompany("Mosaic Data");

    expect(
      within(detail("Mosaic Data")).getByText(database.detail.noSignals),
    ).toBeVisible();
  });

  it("returns focus to the company button when it closes", () => {
    renderScreen();
    openCompany("Quillpay");

    fireEvent.click(
      within(detail("Quillpay")).getByRole("button", {
        name: database.detail.close,
      }),
    );

    expect(
      screen.queryByRole("region", { name: "Quillpay" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quillpay" })).toHaveFocus();
  });

  it("closes on a second press of the same company", () => {
    renderScreen();
    openCompany("Quillpay");
    openCompany("Quillpay");

    expect(
      screen.queryByRole("region", { name: "Quillpay" }),
    ).not.toBeInTheDocument();
  });

  it("updates live after a refresh", async () => {
    renderScreen();
    openCompany("Ledgerline");
    expect(within(detail("Ledgerline")).getByText("104 → 95")).toBeVisible();

    fireEvent.click(refreshButton());
    await finishRefresh();

    const region = detail("Ledgerline");
    expect(within(region).getByText("104 → 94")).toBeVisible();
    expect(within(region).getByText("Just now")).toBeVisible();
    expect(within(region).getByText("Headcount 95 → 94")).toBeVisible();
  });
});
