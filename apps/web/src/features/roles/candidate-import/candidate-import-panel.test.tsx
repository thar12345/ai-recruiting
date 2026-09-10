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
  it("requires an explicit choice from persisted ambiguous matches without another lookup", () => {
    renderWithIntl(
      <CandidateImportPanel
        commitIdempotencyKey={id("1")}
        repairIdempotencyKeys={{ [id("5")]: id("9") }}
        roleId={id("2")}
        workspace={{
          companyId: id("3"),
          roleId: id("2"),
          schemaVersion: 1,
          urlLookupReleaseBlocked: true,
          imports: [
            {
              id: id("4"),
              source: "candidate_csv",
              runId: id("6"),
              status: "failed",
              rowCount: 1,
              succeededRowCount: 0,
              failedRowCount: 1,
              createdAt: "2026-09-10T00:00:00Z",
              completedAt: "2026-09-10T00:01:00Z",
              rows: [
                {
                  id: id("5"),
                  rowNumber: 2,
                  revision: 2,
                  resolution: "ambiguous",
                  errorCode: "ambiguous",
                  personId: null,
                  candidacyId: null,
                  normalized: {
                    fullName: "Synthetic Person",
                    company: "Synthetic Company",
                    title: null,
                    profileText: null,
                    location: null,
                    linkedInUrl: null,
                  },
                  selectionChoices: [
                    {
                      receiptId: id("7"),
                      providerPersonId: "42",
                      fullName: "Synthetic Person",
                      company: "Synthetic Company",
                      title: "Engineer",
                    },
                    {
                      receiptId: id("7"),
                      providerPersonId: "43",
                      fullName: "Synthetic Person",
                      company: "Synthetic Company",
                      title: "Advisor",
                    },
                  ],
                },
              ],
            },
          ],
        }}
      />,
    );
    const first = screen.getByRole("radio", {
      name: "Synthetic Person · Engineer · Synthetic Company",
    });
    const second = screen.getByRole("radio", {
      name: "Synthetic Person · Advisor · Synthetic Company",
    });
    expect(first).not.toBeChecked();
    expect(second).not.toBeChecked();
    expect(first).toBeRequired();
    expect(
      screen.getByRole("button", { name: "Use selected candidate" }),
    ).toBeEnabled();
    expect(
      screen.getByText(
        /Selecting one uses its stored professional evidence and makes no additional lookup/,
      ),
    ).toBeVisible();
  });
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
