import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./candidate-import-actions", () => ({
  candidateImportAction: vi.fn(),
  repairCandidateImportRowAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { CandidateImportPanel } from "./candidate-import-panel";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

describe("CandidateImportPanel", () => {
  it("names the safe URL blocker and exposes the exact CSV template", () => {
    renderWithIntl(
      <CandidateImportPanel
        commitIdempotencyKey={id("1")}
        repairIdempotencyKeys={{}}
        roleId={id("2")}
        workspace={{
          companyId: id("3"),
          imports: [],
          roleId: id("2"),
          schemaVersion: 1,
          urlLookupReleaseBlocked: true,
        }}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Import candidates" }),
    ).toBeVisible();
    expect(
      screen.getByText("LinkedIn URL lookup is release-blocked"),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Download CSV template" }),
    ).toHaveAttribute("href", "/candidate-import-template.csv");
    expect(
      screen.getByLabelText("Candidate CSV (1 MiB maximum)"),
    ).toHaveAttribute("accept", ".csv,text/csv");
  });
});
