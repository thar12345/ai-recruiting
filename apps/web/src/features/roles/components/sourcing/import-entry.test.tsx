import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hold: vi.fn(),
  importAction: vi.fn(),
  statusRun: vi.fn(),
}));
vi.mock("@/features/roles/linkedin-import-actions", () => ({
  importLinkedInProfilesAction: mocks.importAction,
}));
vi.mock("@/features/roles/sourcing-actions", () => ({
  findMoreSourcingMatchesAction: vi.fn(),
  requestSourcingRunRescoreAction: vi.fn(),
  runSourcingSearchAction: vi.fn(),
  stopSourcingRunAction: vi.fn(),
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: vi.fn(),
  rejectCandidateFromResultsAction: vi.fn(),
}));
vi.mock("./sourcing-status-poller", () => ({
  useSourcingPollHold: (pending: boolean) => mocks.hold(pending),
  useSourcingStatusRun: (registration: unknown) =>
    mocks.statusRun(registration),
}));

import type {
  LinkedInImportRowView,
  LinkedInImportView,
} from "@provena/application";
import englishMessages from "../../../../../messages/en.json";
import { toLinkedInImportDisplays } from "@/features/roles/linkedin-import-view-model";
import type { SourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";
import { renderWithIntl } from "@/test/render-with-intl";
import type { CandidateCardsEnv } from "./candidate-cards-component";
import { ImportEntry, type ImportRetryBlockedReason } from "./import-entry";
import {
  loaded,
  reviewRow,
  reviewRun,
  row as cardRow,
  run as cardsRun,
  roleId,
  runId,
  threadId,
} from "@/features/roles/components/candidate-review/results-test-fixtures";

const copy = englishMessages.Product.Role.sourcing.components.import;

const env: CandidateCardsEnv = {
  actor: {
    displayName: "Synthetic Operator",
    memberId: "77777777-7777-4777-8777-777777777777",
  },
  asOfUtc: "2026-10-31",
  locked: false,
  roleId,
  threadId,
};

function importRow(
  overrides: Partial<LinkedInImportRowView> = {},
): LinkedInImportRowView {
  return {
    band: "match",
    candidacyId: null,
    candidacyState: "surfaced",
    eligibility: "eligible",
    errorCode: null,
    exclusionReason: null,
    fullName: "Synthetic Person",
    headline: null,
    linkedinUrl: "https://www.linkedin.com/in/synthetic-person",
    outcome: "imported",
    resultId: null,
    reviewDisposition: "pending",
    rowNumber: 1,
    ...overrides,
  };
}

function entryFor(
  rows: readonly LinkedInImportRowView[],
  overrides: Partial<LinkedInImportView> = {},
) {
  const view: LinkedInImportView = {
    completedAt: "2026-10-31T10:05:00.000Z",
    createdAt: "2026-10-31T10:00:00.000Z",
    failedRowCount: 0,
    failureCode: null,
    importId: "70000000-0000-4000-8000-0000000000a1",
    importedByName: "Synthetic Operator",
    rowCount: rows.length,
    rows,
    runId,
    runNumber: 5,
    runStatus: "completed",
    status: "completed",
    strategyId: threadId,
    succeededRowCount: rows.length,
    ...overrides,
  };
  return toLinkedInImportDisplays([view])[0]!;
}

const failedRows = [
  importRow({
    errorCode: "profile_not_found",
    linkedinUrl: "https://www.linkedin.com/in/gone",
    outcome: "failed",
    rowNumber: 3,
  }),
  importRow({
    errorCode: "provider_timeout",
    linkedinUrl: "https://www.linkedin.com/in/slow",
    outcome: "failed",
    rowNumber: 4,
  }),
];
const settledRows = [
  importRow({ rowNumber: 1 }),
  importRow({
    candidacyState: "cpl_approved",
    linkedinUrl: "https://www.linkedin.com/in/known",
    outcome: "already_in_role",
    rowNumber: 2,
  }),
  ...failedRows,
  importRow({
    linkedinUrl: "https://www.linkedin.com/in/blocked",
    outcome: "suppressed",
    rowNumber: 5,
  }),
];

const cardsData: Readonly<Record<string, SourcingChatCardsData>> = {
  [runId]: {
    asOfUtc: "2026-10-31",
    matches: {
      pagination: {
        hasNext: false,
        hasPrevious: false,
        page: 1,
        pageSize: 100,
        rangeEnd: 1,
        rangeStart: 1,
        totalCount: 1,
        totalPages: 1,
      },
      rows: [
        {
          ...cardRow,
          band: "match",
          checklistEvidence: null,
          fullName: "Synthetic Person",
          linkedinUrl: null,
          resultId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
          review: reviewRow("aaaaaaaa-aaaa-4aaa-8aaa-000000000001", {
            profile: loaded(),
          }),
        },
      ],
    },
    nearMisses: {
      pagination: {
        hasNext: false,
        hasPrevious: false,
        page: 1,
        pageSize: 100,
        rangeEnd: 0,
        rangeStart: 0,
        totalCount: 0,
        totalPages: 0,
      },
      rows: [],
    },
    requirementLabels: {},
    review: reviewRun,
    run: {
      ...cardsRun,
      kind: "checklist",
      source: "linkedin_url_import",
    },
    status: "ready",
  },
};

function renderEntry(
  entry: ReturnType<typeof entryFor>,
  props: Partial<{
    cardsMode: "eager" | "lazy";
    retryBlockedReason: ImportRetryBlockedReason | null;
  }> = {},
) {
  return renderWithIntl(
    <ImportEntry
      cards={{ data: cardsData, env }}
      cardsMode={props.cardsMode ?? "eager"}
      entry={entry}
      retryBlockedReason={props.retryBlockedReason ?? null}
      roleId={roleId}
    />,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("ImportEntry", () => {
  it("names the import, who ran it, and sums up what became of every URL", () => {
    renderEntry(entryFor(settledRows));

    const section = screen.getByRole("region", {
      name: "Manual LinkedIn import, run 5",
    });
    expect(within(section).getByText(copy.title)).toBeVisible();
    expect(
      within(section).getByText(/Imported by Synthetic Operator/u),
    ).toBeVisible();
    expect(
      within(section).getByText(
        "1 imported · 1 already on this role · 1 suppressed · 2 failed",
      ),
    ).toBeVisible();
  });

  it("says how far an import in flight has got, and offers no retry yet", () => {
    renderEntry(
      entryFor(
        [
          importRow({ rowNumber: 1 }),
          importRow({
            linkedinUrl: "https://www.linkedin.com/in/waiting",
            outcome: "pending",
            rowNumber: 2,
          }),
          ...failedRows,
        ],
        { runStatus: "running", status: "processing" },
      ),
    );

    expect(screen.getByRole("status")).toHaveTextContent("3 of 4 processed");
    expect(
      screen.getByText("linkedin.com/in/waiting").parentElement,
    ).toHaveTextContent(copy.outcome.pending);
    expect(
      screen.queryByRole("button", { name: /^Retry/u }),
    ).not.toBeInTheDocument();
    // No cards while the run is still reading profiles.
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
  });

  it("draws the imported people as cards headed by what was imported", () => {
    renderEntry(entryFor(settledRows));

    expect(
      screen.getByRole("heading", { name: "1 imported profile" }),
    ).toBeVisible();
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("lists every URL that was not imported with its reason in words, and nothing imported", () => {
    renderEntry(entryFor(settledRows));

    const list = screen.getByRole("list", { name: copy.listLabel });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      `linkedin.com/in/known${copy.outcome.alreadyApproved}`,
      `linkedin.com/in/gone${copy.failed.profileNotFound}`,
      `linkedin.com/in/slow${copy.failed.providerTimeout}`,
      `linkedin.com/in/blocked${copy.outcome.suppressed}`,
    ]);
  });

  it("draws no card region for an import that brought in no one", () => {
    renderEntry(entryFor(failedRows, { runStatus: "completed" }));
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByText(/imported profile/u)).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("leaves the status poller to follow the import, not its cards", () => {
    renderEntry(entryFor(settledRows));
    expect(mocks.statusRun).not.toHaveBeenCalledWith(
      expect.objectContaining({ runId }),
    );
  });

  describe("an older import", () => {
    it("is a closed group that names what it imported, with no cards read yet", () => {
      renderEntry(entryFor(settledRows), { cardsMode: "lazy" });
      const group = screen.getByRole("button", { name: "1 imported profile" });
      expect(group).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("article")).not.toBeInTheDocument();
    });
  });

  describe("a run whose judging ran out", () => {
    const incomplete = () =>
      entryFor(settledRows, {
        failureCode: "sourcing_scoring_incomplete",
        runStatus: "failed",
        status: "completed",
      });

    it("still draws the imported people and says judging did not finish", () => {
      renderEntry(incomplete());
      expect(screen.getByText(copy.judgingIncomplete)).toBeVisible();
      expect(screen.getAllByRole("article")).toHaveLength(1);
    });

    it("offers the scoring repair for the run's evaluation job, once the cards are read", () => {
      const withJob = {
        ...cardsData,
        [runId]: {
          ...(cardsData[runId] as Extract<
            SourcingChatCardsData,
            { status: "ready" }
          >),
          run: {
            ...(
              cardsData[runId] as Extract<
                SourcingChatCardsData,
                { status: "ready" }
              >
            ).run,
            evaluationJobId: "99999999-9999-4999-8999-999999999999",
          },
        },
      };
      renderWithIntl(
        <ImportEntry
          cards={{ data: withJob, env }}
          cardsMode="eager"
          entry={incomplete()}
          retryBlockedReason={null}
          roleId={roleId}
        />,
      );
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    });

    it("says nothing of judging for an import that finished", () => {
      renderEntry(entryFor(settledRows));
      expect(
        screen.queryByText(copy.judgingIncomplete),
      ).not.toBeInTheDocument();
    });
  });

  describe("Retry failed", () => {
    it("re-submits only the failed URLs, for the chat the import belongs to", async () => {
      mocks.importAction.mockResolvedValue({
        duplicateCount: 0,
        importId: "70000000-0000-4000-8000-0000000000a2",
        status: "queued",
        urlCount: 2,
      });
      renderEntry(entryFor(settledRows));

      const retry = screen.getByRole("button", { name: "Retry 2 failed URLs" });
      await act(async () => {
        fireEvent.click(retry);
      });

      await waitFor(() => expect(mocks.importAction).toHaveBeenCalledOnce());
      const [, formData] = mocks.importAction.mock.calls[0]!;
      expect(formData.get("roleId")).toBe(roleId);
      expect(formData.get("threadId")).toBe(threadId);
      expect(formData.get("urls")).toBe(
        "https://www.linkedin.com/in/gone\nhttps://www.linkedin.com/in/slow",
      );
      expect(formData.get("idempotencyKey")).toEqual(expect.any(String));
    });

    it("says one failed URL in the singular", () => {
      renderEntry(entryFor([importRow(), failedRows[0]!]));
      expect(
        screen.getByRole("button", { name: "Retry 1 failed URL" }),
      ).toBeVisible();
    });

    it("offers nothing to retry when no URL failed", () => {
      renderEntry(entryFor([importRow()]));
      expect(
        screen.queryByRole("button", { name: /^Retry/u }),
      ).not.toBeInTheDocument();
    });

    it.each([
      ["importActive", copy.retryBlocked.importActive],
      ["notApproved", copy.retryBlocked.notApproved],
      ["busy", copy.retryBlocked.busy],
      ["readOnly", copy.retryBlocked.readOnly],
    ] as const)(
      "is disabled when %s, and says why where the button is described",
      (reason, words) => {
        renderEntry(entryFor(settledRows), { retryBlockedReason: reason });
        const retry = screen.getByRole("button", {
          name: "Retry 2 failed URLs",
        });
        expect(retry).toBeDisabled();
        expect(retry).toHaveAccessibleDescription(words);
      },
    );

    it("has no reason to give when it can retry", () => {
      renderEntry(entryFor(settledRows));
      const retry = screen.getByRole("button", { name: "Retry 2 failed URLs" });
      expect(retry).toBeEnabled();
      expect(retry).not.toHaveAttribute("aria-describedby");
    });

    it("shows the refusal in words and holds the poll while it runs", async () => {
      mocks.importAction.mockResolvedValue({
        code: "import-active",
        status: "error",
      });
      renderEntry(entryFor(settledRows));

      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Retry 2 failed URLs" }),
        );
      });

      expect(await screen.findByRole("alert")).toHaveTextContent(
        copy.errors.importActive,
      );
      expect(mocks.hold).toHaveBeenCalledWith(true);
    });

    it("replays the same key when pressed again after a refusal", async () => {
      mocks.importAction.mockResolvedValue({
        code: "unavailable",
        status: "error",
      });
      renderEntry(entryFor(settledRows));
      const retry = () =>
        screen.getByRole("button", { name: "Retry 2 failed URLs" });

      await act(async () => {
        fireEvent.click(retry());
      });
      await screen.findByRole("alert");
      await act(async () => {
        fireEvent.click(retry());
      });

      const keys = mocks.importAction.mock.calls.map(([, form]) =>
        form.get("idempotencyKey"),
      );
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBe(keys[1]);
    });
  });
});
