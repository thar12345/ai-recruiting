import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import type { AutonomousSourcingPolicyState } from "@/features/autonomous-sourcing/autonomous-sourcing-policy-state";
import {
  currentPolicyFixture,
  policyWeekTimeZone,
  seedPolicyFixture,
} from "@/features/autonomous-sourcing/autonomous-sourcing-policy-test-fixtures";
import { toAutonomousSourcingPolicyView } from "@/features/autonomous-sourcing/autonomous-sourcing-policy-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingPolicyPanel } from "./autonomous-sourcing-policy-panel";

const copy = englishMessages.Product.AutonomousSourcing.settings;
const groupTitles = [
  "Spend",
  "Cycle size",
  "Review and next cycle",
  "Learning",
  "Market",
  "Signal fades",
  "Role personas",
];

const ready = (
  policy = currentPolicyFixture(),
): AutonomousSourcingPolicyState => ({
  status: "ready",
  view: toAutonomousSourcingPolicyView(policy, policyWeekTimeZone),
});

function open(title: string) {
  const heading = screen.getByRole("heading", {
    level: 3,
    name: new RegExp(`^${title}`, "u"),
  });
  const trigger = within(heading).getByRole("button");
  fireEvent.click(trigger);
  return trigger;
}

/** The rows of the open group named `title`, as [label, value, takes effect]. */
function rowsOf(title: string) {
  const trigger = screen.getByRole("heading", {
    level: 3,
    name: new RegExp(`^${title}`, "u"),
  });
  const content = trigger.parentElement!.querySelector("dl")!;
  return Array.from(content.querySelectorAll(":scope > div")).map((row) => [
    row.querySelector("dt")!.textContent,
    row.querySelectorAll("dd span")[0]!.textContent,
    row.querySelectorAll("dd span")[1]!.textContent,
  ]);
}

describe("AutonomousSourcingPolicyPanel", () => {
  it("names the region, the version, its UTC day and the operator's reason", () => {
    renderWithIntl(<AutonomousSourcingPolicyPanel state={ready()} />);

    const region = screen.getByRole("region", { name: "Current settings" });
    expect(within(region).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Current settings",
    );
    expect(
      within(region).getByText("Version 3 · Nov 24, 2026 (UTC)"),
    ).toBeVisible();
    expect(
      within(region).getByText(
        "Reason: Raise the cycle cap for the pilot Roles",
      ),
    ).toBeVisible();
    expect(within(region).getByText(copy.description)).toBeVisible();
  });

  it("states the week the weekly target is counted in, with the time zone it runs on", () => {
    renderWithIntl(<AutonomousSourcingPolicyPanel state={ready()} />);

    const region = screen.getByRole("region", { name: "Current settings" });
    expect(
      within(region).getByText(
        "Approval weeks run Monday to Sunday, America/Chicago time.",
      ),
    ).toBeVisible();
    expect(copy.week).toBe(
      "Approval weeks run Monday to Sunday, {timeZone} time.",
    );
  });

  it("names whatever zone the sending policy holds", () => {
    const view = toAutonomousSourcingPolicyView(
      currentPolicyFixture(),
      "Pacific/Auckland",
    );
    renderWithIntl(
      <AutonomousSourcingPolicyPanel state={{ status: "ready", view }} />,
    );

    expect(
      screen.getByText(
        "Approval weeks run Monday to Sunday, Pacific/Auckland time.",
      ),
    ).toBeVisible();
  });

  it("shows the seeded version as the default settings, with no version line and no reason", () => {
    renderWithIntl(
      <AutonomousSourcingPolicyPanel state={ready(seedPolicyFixture())} />,
    );

    expect(screen.getByText("Default settings")).toBeVisible();
    expect(screen.queryByText(/^Version /u)).toBeNull();
    expect(screen.queryByText(/^Reason: /u)).toBeNull();
  });

  it("dates the version in UTC, whatever day it is elsewhere", () => {
    renderWithIntl(
      <AutonomousSourcingPolicyPanel
        state={ready(
          currentPolicyFixture({
            changedAt: new Date("2026-12-01T00:00:01.000Z"),
          }),
        )}
      />,
    );

    expect(screen.getByText("Version 3 · Dec 1, 2026 (UTC)")).toBeVisible();
  });

  it("shows a reason as plain text, whole, and never as markup or a message", () => {
    const reason = `<b>Raise</b> {cycle} *now*\n${"x".repeat(990)}`;
    renderWithIntl(
      <AutonomousSourcingPolicyPanel
        state={ready(currentPolicyFixture({ reason }))}
      />,
    );

    const line = screen.getByText((_content, element) =>
      element?.tagName === "P"
        ? (element.textContent ?? "").startsWith("Reason: ")
        : false,
    );
    expect(line.textContent).toBe(`Reason: ${reason}`);
    expect(line.querySelector("b")).toBeNull();
    expect(line.children).toHaveLength(0);
  });

  it("lists the seven groups collapsed, each as a heading with a button that says how many settings it holds", () => {
    renderWithIntl(<AutonomousSourcingPolicyPanel state={ready()} />);

    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      "Spend2 settings",
      "Cycle size2 settings",
      "Review and next cycle12 settings",
      "Learning4 settings",
      "Market16 settings",
      "Signal fades13 settings",
      "Role personas18 settings",
    ]);
    for (const heading of headings) {
      expect(within(heading).getByRole("button")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
    }
    expect(screen.queryAllByRole("term")).toHaveLength(0);
  });

  it("shows the Role personas numbers, the willingness step on and the go-live date unset", () => {
    renderWithIntl(
      <AutonomousSourcingPolicyPanel state={ready(seedPolicyFixture())} />,
    );
    open("Role personas");

    const rows = new Map(rowsOf("Role personas").map((row) => [row[0], row]));
    expect(rows.size).toBe(18);
    expect(rows.get("Time a review decision can be undone")).toEqual([
      "Time a review decision can be undone",
      "24 hours",
      "Takes effect at once",
    ]);
    expect(
      rows.get("Willingness step before a Role moves to Role personas"),
    ).toEqual([
      "Willingness step before a Role moves to Role personas",
      "On",
      "Takes effect from the next cycle",
    ]);
    expect(rows.get("Roles created from this date start on their own")).toEqual(
      [
        "Roles created from this date start on their own",
        "Not set, so no Role starts on its own",
        "Takes effect at the next background check",
      ],
    );
    expect(rows.get("Most personas a Role keeps")?.[1]).toBe("15");
    expect(rows.get("Share of a search's profiles that must be new")?.[1]).toBe(
      "10%",
    );
    expect(rows.get("Days before the same search may run again")?.[1]).toBe(
      "30 days",
    );
  });

  it("shows a go-live date as written and a switch that is off", () => {
    renderWithIntl(
      <AutonomousSourcingPolicyPanel
        state={ready(
          currentPolicyFixture({
            dateSettings: { autostart_roles_created_from: "2026-12-01" },
            switchSettings: { move_read_enabled: false },
          }),
        )}
      />,
    );
    open("Role personas");

    const rows = new Map(rowsOf("Role personas").map((row) => [row[0], row]));
    expect(
      rows.get("Roles created from this date start on their own")?.[1],
    ).toBe("2026-12-01");
    expect(
      rows.get("Willingness step before a Role moves to Role personas")?.[1],
    ).toBe("Off");
  });

  it("opens and closes a group with its button", () => {
    renderWithIntl(<AutonomousSourcingPolicyPanel state={ready()} />);

    const trigger = open("Spend");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(copy.groups.spend.description)).toBeVisible();
    expect(screen.getAllByRole("term")).toHaveLength(2);

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryAllByRole("term")).toHaveLength(0);
  });

  it("shows spend in dollars with when each value takes effect", () => {
    renderWithIntl(<AutonomousSourcingPolicyPanel state={ready()} />);
    open("Spend");

    expect(rowsOf("Spend")).toEqual([
      ["Spend cap for one cycle", "$80.00", "Takes effect from the next cycle"],
      [
        "Default monthly spend cap for a Role",
        "$600.50",
        "Takes effect at once",
      ],
    ]);
  });

  it("formats each unit: counts, percents, days, credits and small dollar amounts", () => {
    renderWithIntl(<AutonomousSourcingPolicyPanel state={ready()} />);
    open("Cycle size");
    open("Review and next cycle");
    open("Market");

    expect(rowsOf("Cycle size")[0]).toEqual([
      "Profiles kept per company",
      "40",
      "Takes effect from the next cycle",
    ]);
    expect(rowsOf("Review and next cycle")[0]).toEqual([
      "Share of rejected results sampled for review",
      "15%",
      "Takes effect from the next cycle",
    ]);
    const market = new Map(rowsOf("Market").map((row) => [row[0], row]));
    expect(market.get("Amount held for one company lookup")).toEqual([
      "Amount held for one company lookup",
      "$0.0075",
      "Takes effect from the next UTC day",
    ]);
    expect(
      market.get(
        "Days without a Role or live signal before a company is dormant",
      ),
    ).toEqual([
      "Days without a Role or live signal before a company is dormant",
      "120 days",
      "Takes effect at the next market tracking pass",
    ]);
    expect(market.get("Credits held for one headcount backfill")).toEqual([
      "Credits held for one headcount backfill",
      "3 credits",
      "Takes effect from the next UTC day",
    ]);
  });

  it("uses the singular where a value is one", () => {
    const policy = currentPolicyFixture();
    renderWithIntl(
      <AutonomousSourcingPolicyPanel
        state={ready({
          ...policy,
          settings: {
            ...policy.settings,
            market_backfill_reserve_credits: 1,
            market_dormant_after_days: 1,
          },
          marketSignalRules: {
            ...policy.marketSignalRules,
            fadeMonths: { ...policy.marketSignalRules.fadeMonths, layoffs: 1 },
            weights: { ...policy.marketSignalRules.weights, low: 1 },
          },
        })}
      />,
    );
    open("Market");
    open("Signal fades");

    const market = new Map(rowsOf("Market").map((row) => [row[0], row[1]]));
    expect(
      market.get(
        "Days without a Role or live signal before a company is dormant",
      ),
    ).toBe("1 day");
    expect(market.get("Credits held for one headcount backfill")).toBe(
      "1 credit",
    );
    const fades = new Map(
      rowsOf("Signal fades").map((row) => [row[0], row[1]]),
    );
    expect(fades.get("Layoffs")).toBe("Fades after 1 month");
    expect(fades.get("Score added by a low-strength signal")).toBe("1 point");
  });

  it("shows the rules' fades and weights, and says a data-rule signal does not fade", () => {
    renderWithIntl(<AutonomousSourcingPolicyPanel state={ready()} />);
    open("Signal fades");

    const rows = new Map(rowsOf("Signal fades").map((row) => [row[0], row]));
    expect(rows.get("Layoffs")).toEqual([
      "Layoffs",
      "Fades after 18 months",
      "Takes effect at the next daily recompute",
    ]);
    expect(rows.get("Stalled funding")?.[1]).toBe(
      "Does not fade; counts while its data rule holds",
    );
    expect(
      [
        "Score added by a low-strength signal",
        "Score added by a medium-strength signal",
        "Score added by a high-strength signal",
      ].map((label) => rows.get(label)?.[1]),
    ).toEqual(["11 points", "55 points", "90 points"]);
    expect(rows.size).toBe(13);
  });

  it("is read-only: no field, link, switch or button but the seven disclosure buttons", () => {
    renderWithIntl(<AutonomousSourcingPolicyPanel state={ready()} />);
    for (const title of groupTitles) open(title);

    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(
      screen
        .getAllByRole("button")
        .map((button) => button.getAttribute("type")),
    ).toEqual(Array.from({ length: 7 }, () => "button"));
    expect(screen.getAllByRole("button")).toHaveLength(7);
    expect(document.querySelector("form, input, select, textarea")).toBeNull();
  });

  it("opens every group to every one of the 67 rows", () => {
    renderWithIntl(<AutonomousSourcingPolicyPanel state={ready()} />);
    for (const title of groupTitles) open(title);

    expect(screen.getAllByRole("term")).toHaveLength(67);
    expect(screen.getAllByRole("definition")).toHaveLength(67);
  });

  it("says the settings could not be read and shows no value, version or group", () => {
    renderWithIntl(
      <AutonomousSourcingPolicyPanel state={{ status: "unavailable" }} />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Current settings couldn't be loaded",
    );
    expect(screen.getByText(copy.unavailable.description)).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 2, name: "Current settings" }),
    ).toBeVisible();
    expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(0);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByText(/^Version /u)).toBeNull();
    expect(screen.queryByText("Default settings")).toBeNull();
    expect(screen.queryByText(copy.description)).toBeNull();
  });
});
