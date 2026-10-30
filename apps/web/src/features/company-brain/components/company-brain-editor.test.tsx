import type { CompanyBrainSectionSnapshot } from "@provena/application";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/company-brain/company-brain-actions", () => ({
  editCompanyBrainAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyBrainEditor } from "./company-brain-editor";
import englishMessages from "../../../../messages/en.json";

const sections = [
  "what_they_do",
  "stage_and_funding",
  "competitor",
  "talent_source",
  "selling_point",
] as const;

function snapshot(): readonly CompanyBrainSectionSnapshot[] {
  return sections.map((section, index) => ({
    coverage: index === 0 ? "supported" : "unknown",
    items:
      index === 0
        ? [
            {
              itemId: "00000000-0000-4000-8000-000000000501",
              ordinal: 0,
              origin: "web_researched",
              sources: [
                {
                  publishedAt: null,
                  publisher: "example.com",
                  retrievedAt: new Date("2026-09-01T00:00:00Z"),
                  sourceId: "00000000-0000-4000-8000-000000000601",
                  title: "Source",
                  url: "https://example.com/company",
                },
              ],
              stableKey: "what:1",
              text: "Original fact",
            },
          ]
        : [],
    provenance: index === 0 ? "ai_researched" : "legacy_unverified",
    researchedAt: index === 0 ? new Date("2026-09-01T00:00:00Z") : null,
    section,
  }));
}

describe("CompanyBrainEditor", () => {
  it("preserves the draft and requires a reason after a fact changes", async () => {
    renderWithIntl(
      <CompanyBrainEditor
        companyId="00000000-0000-4000-8000-000000000201"
        companySlug="acme"
        expectedCurrentVersionId="00000000-0000-4000-8000-000000000401"
        expectedLockVersion={1}
        sections={snapshot()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit Company Brain" }));
    const fact = screen.getByLabelText("Fact 1 for What they do");
    fireEvent.change(fact, { target: { value: "Updated fact" } });
    expect(
      screen.getByLabelText("Reason for changing What they do"),
    ).toBeRequired();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.change(
      screen.getByLabelText("Reason for changing What they do"),
      {
        target: { value: "Corrected positioning" },
      },
    );
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
    expect(fact).toHaveValue("Updated fact");
  });

  it("supports an explicit clear and cancel without mutating rendered data", async () => {
    renderWithIntl(
      <CompanyBrainEditor
        companyId="00000000-0000-4000-8000-000000000201"
        companySlug="acme"
        expectedCurrentVersionId="00000000-0000-4000-8000-000000000401"
        expectedLockVersion={1}
        sections={snapshot()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit Company Brain" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Remove fact 1 from What they do" }),
    );
    expect(screen.getAllByText("No facts in this section.")).toHaveLength(4);
    expect(
      screen.getByRole("button", { name: "Add fact to What they do" }),
    ).toHaveFocus();
    fireEvent.click(
      screen.getByRole("button", { name: "Add fact to What they do" }),
    );
    expect(screen.getByLabelText("Fact 1 for What they do")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.getByRole("button", { name: "Edit Company Brain" }),
    ).toBeVisible();
  });
});

describe("retired Talent Pool content", () => {
  it("hides its controls while preserving its existing items in an unrelated edit", () => {
    const original = snapshot();
    const historicalItem = {
      ...original[0]!.items[0]!,
      text: "Historical recruiting note",
    };
    const stored = original.map((section) =>
      section.section === "talent_source"
        ? {
            ...section,
            coverage: "supported" as const,
            items: [historicalItem],
          }
        : section,
    );
    const { container } = renderWithIntl(
      <CompanyBrainEditor
        companyId="00000000-0000-4000-8000-000000000201"
        companySlug="acme"
        expectedCurrentVersionId="00000000-0000-4000-8000-000000000401"
        expectedLockVersion={1}
        sections={stored}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: englishMessages.Product.Company.brain.editor.edit,
      }),
    );
    expect(
      screen.queryByRole("group", {
        name: englishMessages.Product.Company.brain.sections.talentPool,
      }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Fact 1 for What they do"), {
      target: { value: "Updated product fact" },
    });
    const submitted = container.querySelector<HTMLInputElement>(
      'input[name="snapshot"]',
    );
    expect(submitted).not.toBeNull();
    expect(JSON.parse(submitted!.value)).toContainEqual({
      section: "talent_source",
      coverage: "supported",
      editReason: null,
      items: [{ itemId: historicalItem.itemId, text: historicalItem.text }],
    });
  });
});
