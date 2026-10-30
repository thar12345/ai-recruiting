import type {
  CompanyBrainResearchView,
  CompanyBrainView,
} from "@provena/application";
import { companyBrainSections } from "@provena/domain";
import englishMessages from "../../../messages/en.json";
import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/company-brain/company-brain-actions", () => ({
  editCompanyBrainAction: vi.fn(),
  requestCompanyBrainRefreshAction: vi.fn(),
  retryCompanyBrainGenerationAction: vi.fn(),
  startCompanyBrainGenerationAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyBrainPanel } from "./company-brain-panel";

const companyId = "00000000-0000-4000-8000-000000000301";

function research(
  overrides: Partial<CompanyBrainResearchView> = {},
): CompanyBrainResearchView {
  return Object.freeze({
    attemptCount: 0,
    failureKind: null,
    jobId: null,
    lastAttemptAt: null,
    state: "idle",
    submittedAt: null,
    ...overrides,
  });
}

function absentView(
  researchView: CompanyBrainResearchView = research({ state: "not_started" }),
): CompanyBrainView {
  return Object.freeze({
    brainId: null,
    companyId,
    content: Object.freeze({ state: "absent" }),
    lockVersion: null,
    refresh: Object.freeze({
      dueAt: null,
      state: "not_available",
      terminalJobId: null,
    }),
    research: researchView,
  });
}

function fullView(schemaVersion = 2): CompanyBrainView {
  const names =
    schemaVersion === 3
      ? companyBrainSections
      : ([
          "what_they_do",
          "stage_and_funding",
          "competitor",
          "talent_source",
          "selling_point",
        ] as const);
  return Object.freeze({
    brainId: "00000000-0000-4000-8000-000000000401",
    companyId,
    content: Object.freeze({
      createdAt: new Date("2026-08-01T00:00:00.000Z"),
      schemaVersion,
      sections: Object.freeze(
        names.map((section, index) =>
          Object.freeze({
            coverage: "supported" as const,
            items: Object.freeze([
              Object.freeze({
                itemId: `00000000-0000-4000-8000-00000000050${index}`,
                ordinal: 0,
                origin:
                  schemaVersion === 1
                    ? ("legacy_unverified" as const)
                    : ("web_researched" as const),
                sources:
                  schemaVersion === 1
                    ? Object.freeze([])
                    : Object.freeze([
                        Object.freeze({
                          publishedAt: null,
                          publisher: "example.com",
                          retrievedAt: new Date("2026-08-01T00:00:00.000Z"),
                          sourceId: `00000000-0000-4000-8000-00000000060${index}`,
                          title: "Company overview",
                          url: "https://example.com/company",
                        }),
                      ]),
                stableKey: `${section}:primary`,
                text: `Persisted ${section} fact`,
              }),
            ]),
            provenance:
              schemaVersion === 1
                ? ("legacy_unverified" as const)
                : ("ai_researched" as const),
            researchedAt:
              schemaVersion === 1 ? null : new Date("2026-08-01T00:00:00.000Z"),
            section,
          }),
        ),
      ),
      state:
        schemaVersion === 1
          ? ("legacy_unverified" as const)
          : ("completed" as const),
      versionId: "00000000-0000-4000-8000-000000000701",
      versionNumber: 1,
    }),
    lockVersion: 1,
    refresh: Object.freeze({
      dueAt: schemaVersion === 1 ? null : new Date("2026-09-01T00:00:00.000Z"),
      state: schemaVersion === 1 ? "legacy_available" : "not_due",
      terminalJobId: null,
    }),
    research: research(),
  });
}

function partialView(): CompanyBrainView {
  const base = fullView();
  if (base.content.state === "absent") return base;
  return Object.freeze({
    ...base,
    content: Object.freeze({
      ...base.content,
      sections: Object.freeze(
        base.content.sections.map((section, index) => {
          if (index >= 3) {
            return Object.freeze({
              ...section,
              coverage: "unknown" as const,
              items: Object.freeze([]),
            });
          }
          if (index === 1) {
            return Object.freeze({
              ...section,
              items: Object.freeze(
                section.items.map((item) =>
                  Object.freeze({
                    ...item,
                    origin: "human_authored" as const,
                    sources: Object.freeze([]),
                  }),
                ),
              ),
              provenance: "cpl_edited" as const,
            });
          }
          if (index === 2) {
            return Object.freeze({
              ...section,
              items: Object.freeze([
                ...section.items,
                Object.freeze({
                  ...section.items[0],
                  itemId: "00000000-0000-4000-8000-000000000599",
                  ordinal: 1,
                  origin: "human_authored" as const,
                  sources: Object.freeze([]),
                  stableKey: "competitor:human",
                  text: "Persisted CPL competitor fact",
                }),
              ]),
              provenance: "mixed" as const,
            });
          }
          return section;
        }),
      ),
      state: "partial" as const,
    }),
  });
}

function emptyView(): CompanyBrainView {
  const base = fullView();
  if (base.content.state === "absent") return base;
  return Object.freeze({
    ...base,
    content: Object.freeze({
      ...base.content,
      sections: Object.freeze(
        base.content.sections.map((section) =>
          Object.freeze({
            ...section,
            coverage: "unknown" as const,
            items: Object.freeze([]),
          }),
        ),
      ),
      state: "empty" as const,
    }),
  });
}

describe("CompanyBrainPanel", () => {
  it("renders eight unavailable sections with the bounded start action", () => {
    renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{ status: "ready", view: absentView() }}
      />,
    );

    expect(screen.getByText("Research has not started")).toBeVisible();
    expect(
      screen.getAllByText("Not enough reliable information found."),
    ).toHaveLength(8);
    expect(
      screen.getByRole("button", { name: "Start research" }),
    ).toBeVisible();
    expect(screen.queryByText(/Warp/u)).not.toBeInTheDocument();
  });

  it("renders persisted facts with safe external source links", () => {
    renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{ status: "ready", view: fullView() }}
      />,
    );

    expect(screen.getByText("Persisted what_they_do fact")).toBeVisible();
    const links = screen.getAllByRole("link", {
      name: "Company overview — example.com",
    });
    expect(links).toHaveLength(4);
    expect(links[0]).toHaveAttribute("href", "https://example.com/company");
    expect(links[0]).toHaveAttribute("target", "_blank");
    expect(links[0]).toHaveAttribute("rel", "noreferrer noopener");
  });

  it("presents the eight research sections as readable bullet lists with their sources", () => {
    renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{ status: "ready", view: fullView(3) }}
      />,
    );
    const labels = englishMessages.Product.Company.brain.sections;
    const orderedLabels = [
      labels.whatTheyDo,
      labels.customersBusinessModel,
      labels.competitors,
      labels.technologyEngineering,
      labels.stageFunding,
      labels.growthMomentum,
      labels.foundersTeam,
      labels.sellPoints,
    ];
    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(orderedLabels);
    for (const name of orderedLabels) {
      const section = screen.getByRole("region", { name });
      const facts = within(section).getByRole("list", {
        name: englishMessages.Product.Company.brain.factsLabel.replace(
          "{section}",
          name,
        ),
      });
      expect(facts).toHaveClass("list-disc");
      const items = within(facts).getAllByRole("listitem");
      expect(items).toHaveLength(1);
      expect(within(items[0]!).getByRole("link")).toHaveAttribute(
        "href",
        "https://example.com/company",
      );
    }
    expect(
      screen.queryByRole("region", { name: labels.talentPool }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: englishMessages.Product.Company.brain.editor.edit,
      }),
    ).toBeVisible();
  });

  it("keeps each fact's sources with that fact instead of pooling links across the section", () => {
    const view = fullView(3);
    if (view.content.state === "absent")
      throw new Error("Expected stored content");
    const original = view.content.sections[0]!;
    const item = original.items[0]!;
    const source = item.sources[0]!;
    renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{
          status: "ready",
          view: {
            ...view,
            content: {
              ...view.content,
              sections: [
                {
                  ...original,
                  items: [
                    item,
                    {
                      ...item,
                      itemId: "00000000-0000-4000-8000-000000000599",
                      ordinal: 1,
                      stableKey: "what_they_do:second",
                      text: "A separate product achievement",
                      sources: [
                        {
                          ...source,
                          sourceId: "00000000-0000-4000-8000-000000000699",
                          title: "Product achievement",
                          url: "https://example.com/achievement",
                        },
                      ],
                    },
                  ],
                },
                ...view.content.sections.slice(1),
              ],
            },
          },
        }}
      />,
    );
    const section = screen.getByRole("region", {
      name: englishMessages.Product.Company.brain.sections.whatTheyDo,
    });
    const items = within(section).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByRole("link")).toHaveAttribute(
      "href",
      "https://example.com/company",
    );
    expect(within(items[1]!).getByRole("link")).toHaveAttribute(
      "href",
      "https://example.com/achievement",
    );
    expect(
      within(items[0]!).queryByRole("link", { name: /Product achievement/u }),
    ).not.toBeInTheDocument();
  });

  it("marks schema-v1 content as legacy with sources unavailable", () => {
    renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{ status: "ready", view: fullView(1) }}
      />,
    );

    expect(screen.getByText("Legacy content")).toBeVisible();
    expect(
      screen.getAllByText("Legacy content — sources unavailable"),
    ).toHaveLength(4);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("renders partial supported and unknown sections with explicit ownership", () => {
    renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{ status: "ready", view: partialView() }}
      />,
    );

    expect(screen.getAllByText("Machine researched")).toHaveLength(2);
    expect(screen.getByText("CPL edited")).toBeVisible();
    expect(screen.getByText("Machine + CPL")).toBeVisible();
    expect(
      screen.getAllByText("Not enough reliable information found."),
    ).toHaveLength(1);
  });

  it("renders an explicit empty research result", () => {
    renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{ status: "ready", view: emptyView() }}
      />,
    );

    expect(
      screen.getByText("Research completed with no supported facts"),
    ).toBeVisible();
    expect(
      screen.getAllByText("Not enough reliable information found."),
    ).toHaveLength(4);
  });

  it.each([
    ["pending", "Research queued"],
    ["processing", "Research in progress"],
    ["retrying", "Research retrying"],
    ["stale", "Research result not applied"],
  ] as const)("renders the %s research state", (state, title) => {
    renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{
          status: "ready",
          view: absentView(
            research({
              state,
              submittedAt: new Date("2026-09-02T12:00:00.000Z"),
            }),
          ),
        }}
      />,
    );
    expect(
      screen.getByText(
        state === "stale"
          ? title
          : englishMessages.Product.Company.brain.research.preparing.title,
      ),
    ).toBeVisible();
  });

  it.each(["pending", "processing", "retrying"] as const)(
    "shows a busy initial Brain while %s without implying research found nothing",
    (state) => {
      const copy = englishMessages.Product.Company.brain;
      renderWithIntl(
        <CompanyBrainPanel
          companySlug="stored-company"
          state={{ status: "ready", view: absentView(research({ state })) }}
        />,
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        copy.research.preparing.title,
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        copy.research.preparing.description,
      );
      expect(
        screen.getByRole("region", { name: copy.research.preparing.sections }),
      ).toHaveAttribute("aria-busy", "true");
      expect(screen.queryByText(copy.unknown)).not.toBeInTheDocument();
      expect(
        screen.queryByText(copy.origins.unavailable),
      ).not.toBeInTheDocument();
    },
  );

  it("keeps existing facts visible during a research refresh", () => {
    const view = fullView(3);
    renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{
          status: "ready",
          view: { ...view, research: research({ state: "processing" }) },
        }}
      />,
    );
    expect(screen.getByText("Persisted what_they_do fact")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      englishMessages.Product.Company.brain.research.states.processing.title,
    );
    expect(
      screen.queryByRole("region", {
        name: englishMessages.Product.Company.brain.research.preparing.sections,
      }),
    ).not.toBeInTheDocument();
  });

  it("renders dead-letter and local unavailable states without internals", () => {
    const { rerender } = renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{
          status: "ready",
          view: {
            ...absentView(
              research({
                failureKind: "exhausted",
                jobId: "00000000-0000-4000-8000-000000000801",
                state: "dead_lettered",
              }),
            ),
            brainId: "00000000-0000-4000-8000-000000000401",
            lockVersion: 0,
          },
        }}
      />,
    );
    expect(screen.getByText("Automatic retries exhausted")).toBeVisible();
    expect(
      screen.queryByText(/error_code|claim|provider_/u),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Retry research" }),
    ).toBeVisible();

    rerender(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{ status: "unavailable" }}
      />,
    );
    expect(screen.getByText("Company Brain unavailable")).toBeVisible();
  });

  it("shows a due refresh action while keeping current content editable", () => {
    const view = fullView();
    renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{
          status: "ready",
          view: {
            ...view,
            refresh: {
              dueAt: new Date("2026-09-01T00:00:00Z"),
              state: "due",
              terminalJobId: null,
            },
          },
        }}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Refresh research" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Edit Company Brain" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Public-web research is due for machine-owned sections.",
      ),
    ).toBeVisible();
  });

  it("renders a safe failed-research category and attempt time", () => {
    renderWithIntl(
      <CompanyBrainPanel
        companySlug="stored-company"
        state={{
          status: "ready",
          view: absentView(
            research({
              failureKind: "credits",
              lastAttemptAt: new Date("2026-09-02T12:00:00.000Z"),
              state: "failed",
            }),
          ),
        }}
      />,
    );

    expect(screen.getByText("Research failed")).toBeVisible();
    expect(
      screen.getByText(
        "The research provider has no available credits. Existing content remains unchanged.",
      ),
    ).toBeVisible();
    expect(screen.getByText(/Last attempt/u)).toBeVisible();
    expect(
      screen.queryByText(/provider_credits_exhausted/u),
    ).not.toBeInTheDocument();
  });
});
