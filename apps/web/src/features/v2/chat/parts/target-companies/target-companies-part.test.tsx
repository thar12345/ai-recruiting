import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  targetCompaniesProductEngineerSample,
  targetCompaniesSample,
} from "@/features/v2/sample-data/chat/target-companies";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { TargetCompaniesPart } from "./target-companies-part";

const copy = englishMessages.V2.Chat.parts.targetCompanies;
const heading = "Target companies for Founding Engineer · String";

function renderPart(data = targetCompaniesSample) {
  const { actions, calls } = recordingV2ChatPartActions();

  renderWithIntl(<TargetCompaniesPart data={data} actions={actions} />);

  return { calls };
}

function bodyRows(): HTMLElement[] {
  return screen.getAllByRole("row").slice(1);
}

describe("TargetCompaniesPart", () => {
  it("shows the ranked table under a heading for screen readers", () => {
    renderPart();

    const title = screen.getByRole("heading", { level: 3, name: heading });
    const region = screen.getByRole("region", { name: heading });
    const table = screen.getByRole("table", { name: copy.label });

    expect(title).toHaveClass("sr-only");
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toContainElement(table);
    expect(
      screen
        .getAllByRole("columnheader")
        .map((header) => header.textContent?.replace("#", "")),
    ).toEqual([
      copy.columns.rank,
      copy.columns.company,
      copy.columns.source,
      copy.columns.why,
      copy.columns.status,
      copy.columns.openness,
    ]);
  });

  it("lists every target in order with its source, reason, status and openness", () => {
    renderPart();

    const rows = bodyRows();

    expect(rows).toHaveLength(targetCompaniesSample.companies.length);
    expect(rows[0]).toHaveTextContent(
      "1Corvid LabsMentionedNamed in the Role BrainSearching50",
    );
    expect(rows[1]).toHaveTextContent(
      "2QuillpayMarketLayoffs and shrinking headcount; similar stackSearching60",
    );
    expect(rows[5]).toHaveTextContent(
      "6OtterlyMemberPinned by Your NameQueued0",
    );
    expect(
      rows.map((row) => within(row).getAllByRole("cell")[1]?.textContent),
    ).toEqual(targetCompaniesSample.companies.map(({ name }) => name));
  });

  it("marks the dropped row with text, last, and not as a rank", () => {
    renderPart();

    const last = bodyRows().at(-1);

    expect(last).toHaveAttribute("data-state", "dropped");
    expect(last).toHaveTextContent(
      `${copy.notRankedSymbol}${copy.notRanked}Juniper HealthRecommendedToo large compared with the client${copy.status.dropped}10`,
    );
    expect(
      within(last as HTMLElement).getByText(copy.notRankedSymbol),
    ).toHaveAttribute("aria-hidden", "true");
    expect(
      bodyRows()
        .slice(0, -1)
        .every((row) => row.getAttribute("data-state") === "ranked"),
    ).toBe(true);
  });

  it("shows no dropped row when every target is ranked", () => {
    renderPart(targetCompaniesProductEngineerSample);

    expect(bodyRows()).toHaveLength(2);
    expect(screen.queryByText(copy.notRanked)).not.toBeInTheDocument();
    expect(screen.queryByText(copy.status.dropped)).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Target companies for Product Engineer · String",
      }),
    ).toBeInTheDocument();
  });

  it("calls no action", () => {
    const { calls } = renderPart();

    expect(calls).toEqual({
      sendPrompt: [],
      openConfirmation: [],
      confirm: [],
      cancel: [],
      linkTo: [],
      showToast: [],
    });
  });
});
