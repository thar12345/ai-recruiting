import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import type {
  AutonomousSourcingPersonaView,
  AutonomousSourcingReadyCompanyView,
  AutonomousSourcingSearchesView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-searches-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingPersonaList } from "./autonomous-sourcing-persona-list";

const copy = englishMessages.Product.AutonomousSourcing.role.searches;
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const persona = (
  overrides: Partial<AutonomousSourcingPersonaView> = {},
): AutonomousSourcingPersonaView => ({
  education: null,
  employment: "current",
  experienceMaxYears: 12,
  experienceMinYears: 5,
  locations: ["London", "Manchester"],
  minTenureMonths: 12,
  origin: "agent",
  personaVersionId: id(30),
  rationale: "Senior engineers who run payment systems.",
  titles: ["Staff Engineer", "Engineering Manager", "Tech Lead"],
  versionNumber: 2,
  writtenAt: "2026-11-19T17:02:00.000Z",
  writtenInCycle: 2,
  ...overrides,
});
const ready = (
  overrides: Partial<AutonomousSourcingReadyCompanyView> = {},
): AutonomousSourcingReadyCompanyView => ({
  cyclePersonaId: id(1),
  domain: "stripe.com",
  name: "Stripe",
  persona: persona(),
  reused: false,
  reusedFromCycle: null,
  sourceGroup: "mentioned",
  targetCompanyId: id(2),
  versionCount: 2,
  ...overrides,
});
const company = (n: number, name: string) => ({
  cyclePersonaId: id(n),
  domain: null,
  name,
  sourceGroup: "mentioned" as const,
  targetCompanyId: id(n + 100),
  versionCount: 0,
});
const base: AutonomousSourcingSearchesView = {
  cycleNumber: 2,
  emptyKey: null,
  notReached: [],
  promptAvailable: true,
  ready: [],
  skipped: [],
  stopReason: null,
  truncated: false,
  waiting: [],
};

describe("AutonomousSourcingPersonaList", () => {
  it.each([
    ["none", copy.empty.none],
    ["unavailable", copy.empty.unavailable],
    ["noCompanies", copy.empty.noCompanies],
  ] as const)("explains the %s empty state", (emptyKey, text) => {
    renderWithIntl(
      <AutonomousSourcingPersonaList view={{ ...base, emptyKey }} />,
    );

    expect(screen.getByText(text.title)).toBeVisible();
    expect(screen.getByText(text.description)).toBeVisible();
  });

  it("says what the page is, in an empty state and beside a list", () => {
    const { unmount } = renderWithIntl(
      <AutonomousSourcingPersonaList view={{ ...base, emptyKey: "none" }} />,
    );
    expect(screen.getByText(copy.description)).toBeVisible();
    unmount();

    renderWithIntl(
      <AutonomousSourcingPersonaList view={{ ...base, ready: [ready()] }} />,
    );
    expect(screen.getByText(copy.description)).toBeVisible();
  });

  it("says the step is off when it is, in an empty state and beside a list", () => {
    const { unmount } = renderWithIntl(
      <AutonomousSourcingPersonaList
        view={{ ...base, emptyKey: "unavailable", promptAvailable: false }}
      />,
    );
    expect(screen.getByText(copy.promptOff)).toBeVisible();
    expect(screen.getByText("Not available")).toBeVisible();
    expect(
      screen.getByText(
        "The search persona step isn't switched on yet. Nothing was spent.",
      ),
    ).toBeVisible();
    unmount();

    renderWithIntl(
      <AutonomousSourcingPersonaList
        view={{ ...base, promptAvailable: false, ready: [ready()] }}
      />,
    );
    expect(screen.getByText(copy.promptOff)).toBeVisible();
    expect(screen.getByText("Stripe")).toBeVisible();
  });

  it("says nothing about the prompt while it is on", () => {
    renderWithIntl(
      <AutonomousSourcingPersonaList view={{ ...base, ready: [ready()] }} />,
    );
    expect(screen.queryByText(copy.promptOff)).toBeNull();
  });

  it("writes a persona in plain words with its version line", () => {
    renderWithIntl(
      <AutonomousSourcingPersonaList view={{ ...base, ready: [ready()] }} />,
    );

    const section = screen.getByRole("region", {
      name: `${copy.groups.ready} (1)`,
    });
    const item = within(section).getByRole("listitem");
    expect(
      within(item).getByRole("heading", { level: 3, name: "Stripe" }),
    ).toBeVisible();
    expect(within(item).getByText("stripe.com")).toBeVisible();
    expect(within(item).getByText(copy.sourceGroups.mentioned)).toBeVisible();
    expect(
      within(item).getByText("People who work at Stripe now."),
    ).toBeVisible();
    expect(
      within(item).getByText(
        "Titles: Staff Engineer, Engineering Manager, or Tech Lead.",
      ),
    ).toBeVisible();
    expect(
      within(item).getByText("Based in London or Manchester."),
    ).toBeVisible();
    expect(
      within(item).getByText("5 to 12 years of experience."),
    ).toBeVisible();
    expect(
      within(item).getByText("In the role for at least 12 months."),
    ).toBeVisible();
    expect(
      within(item).getByText("Why: Senior engineers who run payment systems."),
    ).toBeVisible();
    expect(
      within(item).getByText(
        "Version 2 · Written by the persona agent · Nov 19, 2026",
      ),
    ).toBeVisible();
    expect(within(item).queryByText(/Education/u)).toBeNull();
  });

  it.each([
    ["former", "People who used to work at Stripe."],
    ["either", "People who work or used to work at Stripe."],
  ] as const)("reads %s employment", (employment, sentence) => {
    renderWithIntl(
      <AutonomousSourcingPersonaList
        view={{
          ...base,
          ready: [ready({ persona: persona({ employment }) })],
        }}
      />,
    );
    expect(screen.getByText(sentence)).toBeVisible();
  });

  it("reads no locations as anywhere, an open range, one title, one month and an education", () => {
    renderWithIntl(
      <AutonomousSourcingPersonaList
        view={{
          ...base,
          ready: [
            ready({
              persona: persona({
                education: "A degree in computer science",
                experienceMaxYears: null,
                experienceMinYears: 8,
                locations: [],
                minTenureMonths: 1,
                titles: ["Staff Engineer"],
              }),
            }),
          ],
        }}
      />,
    );

    expect(screen.getByText("Based anywhere.")).toBeVisible();
    expect(screen.getByText("8 or more years of experience.")).toBeVisible();
    expect(screen.getByText("Title: Staff Engineer.")).toBeVisible();
    expect(screen.getByText("In the role for at least 1 month.")).toBeVisible();
    expect(
      screen.getByText("Education: A degree in computer science."),
    ).toBeVisible();
  });

  it("reads a range that starts and ends in the same year, and a tenure of none", () => {
    renderWithIntl(
      <AutonomousSourcingPersonaList
        view={{
          ...base,
          ready: [
            ready({
              persona: persona({
                experienceMaxYears: 5,
                experienceMinYears: 5,
                minTenureMonths: 0,
              }),
            }),
          ],
        }}
      />,
    );
    expect(screen.getByText("5 years of experience.")).toBeVisible();
    expect(screen.getByText("Any time in the role.")).toBeVisible();
  });

  it("says where a reused or Member-written persona came from", () => {
    renderWithIntl(
      <AutonomousSourcingPersonaList
        view={{
          ...base,
          ready: [
            ready({ reused: true, reusedFromCycle: 1 }),
            ready({
              cyclePersonaId: id(5),
              persona: persona({ origin: "human_edit", writtenInCycle: null }),
              reused: true,
              reusedFromCycle: null,
              targetCompanyId: id(6),
            }),
          ],
        }}
      />,
    );

    expect(screen.getByText("Reused from cycle 1.")).toBeVisible();
    expect(screen.getByText("Reused from an earlier cycle.")).toBeVisible();
    expect(
      screen.getByText("Version 2 · Written by a Member · Nov 19, 2026"),
    ).toBeVisible();
  });

  it("lists waiting, skipped and not reached companies in their own groups", () => {
    renderWithIntl(
      <AutonomousSourcingPersonaList
        view={{
          ...base,
          notReached: [company(4, "Delta Co")],
          ready: [ready()],
          skipped: [
            { ...company(2, "Beta Co"), reason: "protected_attribute" },
            { ...company(3, "Gamma Co"), reason: "interrupted" },
          ],
          truncated: true,
          waiting: [company(5, "Epsilon Co")],
        }}
      />,
    );

    const skipped = screen.getByRole("region", {
      name: `${copy.groups.skipped} (2)`,
    });
    expect(
      within(skipped).getByText(copy.skipReasons.protected_attribute),
    ).toBeVisible();
    expect(
      within(skipped).getByText(copy.skipReasons.interrupted),
    ).toBeVisible();
    expect(
      within(
        screen.getByRole("region", { name: `${copy.groups.waiting} (1)` }),
      ).getByText("Epsilon Co"),
    ).toBeVisible();
    expect(
      within(
        screen.getByRole("region", { name: `${copy.groups.notReached} (1)` }),
      ).getByText("Delta Co"),
    ).toBeVisible();
    expect(screen.getByText(copy.truncated)).toBeVisible();
  });

  it.each(Object.keys(copy.skipReasons) as (keyof typeof copy.skipReasons)[])(
    "explains the %s skip in plain words",
    (reason) => {
      renderWithIntl(
        <AutonomousSourcingPersonaList
          view={{
            ...base,
            skipped: [{ ...company(2, "Beta Co"), reason }],
          }}
        />,
      );
      expect(screen.getByText(copy.skipReasons[reason])).toBeVisible();
    },
  );

  it("draws nothing editable", () => {
    renderWithIntl(
      <AutonomousSourcingPersonaList
        view={{
          ...base,
          ready: [ready()],
          skipped: [{ ...company(3, "Gamma Co"), reason: "output_invalid" }],
        }}
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
