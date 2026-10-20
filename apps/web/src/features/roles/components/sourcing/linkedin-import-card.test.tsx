import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/roles/linkedin-import-actions", () => ({
  importLinkedInProfilesAction: vi.fn(),
}));
vi.mock("./sourcing-status-poller", () => ({
  useSourcingPollHold: () => undefined,
}));
vi.mock("next/link", () => import("@/test/next-link-stub"));

import type {
  LinkedInImportRowView,
  LinkedInImportView,
} from "@provena/application";
import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { LinkedInImportCard } from "./linkedin-import-card";

const copy = englishMessages.Product.Role.sourcing.linkedinImport;
const roleId = "11111111-1111-4111-8111-111111111111";
const runId = "22222222-2222-4222-8222-222222222222";
const strategyId = "33333333-3333-4333-8333-333333333333";
const resultId = "44444444-4444-4444-8444-444444444444";

function row(
  overrides: Partial<LinkedInImportRowView> = {},
): LinkedInImportRowView {
  return {
    band: "match",
    candidacyId: "55555555-5555-4555-8555-555555555555",
    candidacyState: "surfaced",
    eligibility: "eligible",
    errorCode: null,
    exclusionReason: null,
    fullName: "Jane Doe",
    headline: "Sales @ Acme",
    linkedinUrl: "https://www.linkedin.com/in/jane-doe",
    outcome: "imported",
    resultId,
    reviewDisposition: "pending",
    rowNumber: 1,
    ...overrides,
  };
}

function importView(
  rows: readonly LinkedInImportRowView[],
  overrides: Partial<LinkedInImportView> = {},
): LinkedInImportView {
  return {
    completedAt: "2026-10-19T12:00:00.000Z",
    createdAt: "2026-10-19T11:00:00.000Z",
    failedRowCount: 0,
    importId: "66666666-6666-4666-8666-666666666666",
    importedByName: "Synthetic Operator",
    rowCount: rows.length,
    rows,
    runId,
    runNumber: 4,
    runStatus: "completed",
    status: "completed",
    strategyId,
    succeededRowCount: rows.length,
    ...overrides,
  };
}

const failed = row({
  band: null,
  candidacyId: null,
  candidacyState: null,
  errorCode: "profile_not_found",
  fullName: null,
  headline: null,
  linkedinUrl: "https://www.linkedin.com/in/gone",
  outcome: "failed",
  resultId: null,
  rowNumber: 2,
});

function renderCard(
  imports: readonly LinkedInImportView[],
  importActive = false,
) {
  return renderWithIntl(
    <LinkedInImportCard
      data={{ imports, status: "ready" }}
      importActive={importActive}
      roleId={roleId}
    />,
  );
}

describe("LinkedInImportCard", () => {
  beforeEach(() => vi.clearAllMocks());

  it("names the source, who ran the import and when", () => {
    renderCard([importView([row()])]);

    const section = screen.getByRole("region", {
      name: "Manual LinkedIn import, run 4",
    });
    expect(section).toHaveTextContent("Imported by Synthetic Operator on");
    expect(
      screen.getByRole("heading", { level: 2, name: copy.card.title }),
    ).toBeInTheDocument();
  });

  it("says when an import ran, without a name, when the Member has none", () => {
    renderCard([importView([row()], { importedByName: null })]);

    const section = screen.getByRole("region", {
      name: "Manual LinkedIn import, run 4",
    });
    expect(section).toHaveTextContent(/Imported on /u);
    expect(section).not.toHaveTextContent(/Imported by/u);
    expect(section).not.toHaveTextContent(/\bby\s+on\b/u);
  });

  it("gives each import its own landmark name by run", () => {
    renderCard([
      importView([row()], { runNumber: 5 }),
      importView([row()], {
        importId: "77777777-7777-4777-8777-777777777777",
        runNumber: 4,
      }),
    ]);

    expect(
      screen
        .getAllByRole("region")
        .map((section) => section.getAttribute("aria-label")),
    ).toEqual([
      "Manual LinkedIn import, run 5",
      "Manual LinkedIn import, run 4",
    ]);
  });

  it("shows every URL with its outcome in words and a link to the person in Review", () => {
    renderCard([
      importView([
        row(),
        row({
          candidacyState: "cpl_approved",
          fullName: "Sophia Armitano",
          linkedinUrl: "https://www.linkedin.com/in/sophia-armitano",
          outcome: "already_in_role",
          resultId: null,
          rowNumber: 2,
        }),
        failed,
      ]),
    ]);

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Jane Doe");
    expect(items[0]).toHaveTextContent(copy.outcome.readyToReview);
    expect(
      within(items[0]!).getByRole("link", { name: /Review/u }),
    ).toHaveAttribute("href", expect.stringContaining(`candidate=${resultId}`));
    expect(items[1]).toHaveTextContent("Sophia Armitano");
    expect(items[1]).toHaveTextContent(copy.outcome.alreadyApproved);
    expect(within(items[1]!).queryByRole("link")).not.toBeInTheDocument();
    expect(items[2]).toHaveTextContent("linkedin.com/in/gone");
    expect(items[2]).toHaveTextContent(copy.failed.profileNotFound);
  });

  it("summarizes a finished import and offers to open it in Review", () => {
    renderCard([importView([row(), failed])]);

    expect(screen.getByRole("status")).toHaveTextContent(
      "1 imported · 0 already on this role · 0 suppressed · 1 failed",
    );
    expect(
      screen.getByRole("link", { name: /Open in Review/u }),
    ).toHaveAttribute("href", expect.stringContaining(`run=${runId}`));
  });

  it("offers a retry only for the failed URLs, naming how many", () => {
    renderCard([importView([row(), failed])]);

    expect(
      screen.getByRole("button", { name: "Retry 1 failed URL" }),
    ).toBeEnabled();
  });

  it("offers no retry when nothing failed", () => {
    renderCard([importView([row()])]);

    expect(
      screen.queryByRole("button", { name: /Retry/u }),
    ).not.toBeInTheDocument();
  });

  it("disables the retry while another import runs", () => {
    renderCard([importView([row(), failed])], true);

    expect(
      screen.getByRole("button", { name: "Retry 1 failed URL" }),
    ).toBeDisabled();
  });

  it("shows progress, with no retry or Review link, for an import in flight", () => {
    renderCard([
      importView(
        [
          row(),
          row({
            band: null,
            candidacyId: null,
            candidacyState: null,
            outcome: "processing",
            resultId: null,
            rowNumber: 2,
          }),
        ],
        { runStatus: "running", status: "processing" },
      ),
    ]);

    expect(screen.getByRole("status")).toHaveTextContent("1 of 2 processed");
    expect(screen.getByText(copy.outcome.processing)).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Open in Review/u }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Retry/u }),
    ).not.toBeInTheDocument();
  });

  it("explains an empty card", () => {
    renderCard([]);
    expect(screen.getByText(copy.card.empty)).toBeInTheDocument();
  });

  it("says imports are unavailable rather than showing an empty list", () => {
    renderWithIntl(
      <LinkedInImportCard
        data={{ status: "unavailable" }}
        importActive={false}
        roleId={roleId}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.card.unavailableTitle,
    );
    expect(screen.queryByText(copy.card.empty)).not.toBeInTheDocument();
  });

  it("renders nothing for a Role that was not found", () => {
    const { container } = renderWithIntl(
      <LinkedInImportCard
        data={{ status: "not_found" }}
        importActive={false}
        roleId={roleId}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
