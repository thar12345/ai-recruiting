import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  importAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("./candidate-import-actions", () => ({
  candidateImportAction: mocks.importAction,
  repairCandidateImportRowAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { CandidateImportPanel } from "./candidate-import-panel";
import type { CandidateImportActionState } from "./candidate-import-state";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

describe("CandidateImportPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a queued commit from its own response, then refreshes once because the commit does not revalidate", async () => {
    const url = "https://www.linkedin.com/in/synthetic-import";
    const preview: CandidateImportActionState = {
      artifact: null,
      inputKind: "linkedin_urls",
      inputSha256: "a".repeat(64),
      lookupMaximumMilliCredits: 0,
      preview: {
        byteCount: url.length,
        globalIssues: [],
        kind: "linkedin_urls",
        rows: [
          {
            duplicateOfRowNumber: null,
            issues: [],
            normalized: {
              company: null,
              fullName: null,
              linkedInUrl: url,
              location: null,
              profileText: null,
              title: null,
            },
            raw: { linkedin_url: url },
            rowNumber: 1,
            selectable: true,
          },
        ],
        supportedColumns: [
          "linkedin_url",
          "full_name",
          "company",
          "title",
          "location",
          "profile_text",
        ],
      },
      scoringAttemptCeiling: 1,
      selectedRowNumbers: [1],
      status: "preview",
      urlLookupBlockedCount: 1,
    };
    mocks.importAction.mockResolvedValueOnce(preview).mockResolvedValueOnce({
      importId: id("10"),
      runId: id("11"),
      status: "queued",
    });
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
    const panel = screen.getByTestId("candidate-import-panel");
    const urls = () =>
      within(panel).getByLabelText(
        "One canonical LinkedIn profile URL per line",
      );
    fireEvent.change(within(panel).getByLabelText("Input type"), {
      target: { value: "linkedin_urls" },
    });
    fireEvent.change(urls(), { target: { value: url } });
    fireEvent.click(
      within(panel).getByRole("button", { name: "Preview rows" }),
    );
    const confirm = await within(panel).findByRole("button", {
      name: "Confirm selected rows",
    });
    expect(mocks.refresh).not.toHaveBeenCalled();

    // jsdom resets the form after an action despite the panel's prevented
    // reset (browsers keep the value), and then refuses the required field.
    fireEvent.change(urls(), { target: { value: url } });
    fireEvent.click(confirm);

    expect(
      await within(panel).findByText(
        "Import queued. The new sourcing run will appear in run history.",
      ),
    ).toBeVisible();
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.importAction).toHaveBeenCalledTimes(2);
  });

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
