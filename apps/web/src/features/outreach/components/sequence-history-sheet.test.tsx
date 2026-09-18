import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The sheet reaches the Server Action module, which is `server-only`. Mocking
// it keeps this file about what a CPL reads and what the sheet posts.
const actions = vi.hoisted(() => ({
  loadCampaignSequenceHistoryAction: vi.fn(),
  restoreCampaignSequenceVersionAction: vi.fn(),
  saveCampaignSequenceAction: vi.fn(),
}));
vi.mock("@/features/outreach/sequence-actions", () => actions);

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { SequenceHistorySheet } from "./sequence-history-sheet";
import type {
  CampaignSequenceHistoryEntryView,
  CampaignSequenceSummaryLine,
  CampaignSequenceView,
} from "@/features/outreach/sequence-view-model";

const sequence = englishMessages.Product.Outreach.sequence;
const roleId = "11111111-1111-4111-8111-111111111111";
const campaignId = "22222222-2222-4222-8222-222222222222";
const versionId = "33333333-3333-4333-8333-333333333333";
const olderVersionId = "44444444-4444-4444-8444-444444444444";
const now = new Date("2026-09-04T12:00:00.000Z");

function step(position: number, dayOffset: number, subject: string | null) {
  return Object.freeze({
    body: Object.freeze([
      Object.freeze({
        children: Object.freeze([
          Object.freeze({
            kind: "text" as const,
            text: `Body of step ${position}.`,
          }),
        ]),
        kind: "paragraph" as const,
      }),
    ]),
    dayOffset,
    id: `55555555-5555-4555-8555-55555555555${position}`,
    position,
    subject,
    variables: Object.freeze([]),
  });
}

function entry(
  overrides: Partial<CampaignSequenceHistoryEntryView> = {},
): CampaignSequenceHistoryEntryView {
  return Object.freeze({
    authorName: "Sam Whitfield",
    createdAt: "2026-09-02T15:00:00.000Z",
    id: versionId,
    isClientReviewed: false,
    isCurrent: true,
    isLaunched: false,
    origin: "cpl_edited",
    steps: Object.freeze([step(1, 0, "quick one"), step(2, 3, null)]),
    versionNumber: 4,
    ...overrides,
  });
}

const olderEntry = entry({
  authorName: null,
  createdAt: "2026-09-01T09:00:00.000Z",
  id: olderVersionId,
  isClientReviewed: true,
  isCurrent: false,
  origin: "agent_drafted",
  versionNumber: 3,
});

function view(
  summaryLine: CampaignSequenceSummaryLine = {
    dayOffsets: [0, 3],
    kind: "unreviewed",
    stepCount: 2,
  },
): CampaignSequenceView {
  return Object.freeze({
    campaignId,
    campaignLockVersion: "4",
    clientReview: { kind: "not_reviewed" } as const,
    clientReviewedVersionId: olderVersionId,
    companyBrainPending: false,
    currentVersion: null,
    currentVersionId: versionId,
    draft: null,
    generatedAt: now.toISOString(),
    linkInserts: { companyDomainHref: null, jobDescriptionHref: null },
    roleBrainApproved: true,
    roleId,
    summaryLine,
  });
}

function loaded(versions = [entry(), olderEntry], truncated = false) {
  return {
    history: { generatedAt: now.toISOString(), truncated, versions },
    status: "loaded" as const,
  };
}

async function openHistory(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: sequence.history.open }));
  await screen.findByRole("heading", { name: sequence.history.title });
}

beforeEach(() => {
  actions.loadCampaignSequenceHistoryAction.mockReset();
  actions.loadCampaignSequenceHistoryAction.mockResolvedValue(loaded());
  actions.restoreCampaignSequenceVersionAction.mockReset();
});

// `screens.md` SC20. Number, author, time, origin, and which version the
// client reviewed and which one launched.
describe("the history list", () => {
  it("names every version, who wrote it, when and how", async () => {
    renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();

    const rows = await screen.findAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("v4")).toBeVisible();
    expect(
      within(rows[0]!).getByText(
        "Sam Whitfield edited this · Sep 2, 2026, 03:00 PM",
      ),
    ).toBeVisible();
    expect(
      within(rows[0]!).getByText(sequence.history.row.current),
    ).toBeVisible();

    // `app.members.display_name` is nullable, so a version whose author cannot
    // be named still says what happened and when.
    expect(within(rows[1]!).getByText("v3")).toBeVisible();
    expect(
      within(rows[1]!).getByText("Agent-drafted · Sep 1, 2026, 09:00 AM"),
    ).toBeVisible();
    expect(
      within(rows[1]!).getByText(sequence.history.row.clientReviewed),
    ).toBeVisible();
  });

  it("reloads an open sheet when a new version becomes current", async () => {
    const nextVersionId = "77777777-7777-4777-8777-777777777777";
    actions.loadCampaignSequenceHistoryAction
      .mockResolvedValueOnce(loaded())
      .mockResolvedValueOnce(
        loaded([
          entry({
            id: nextVersionId,
            isCurrent: true,
            versionNumber: 5,
          }),
          entry({ isCurrent: false }),
          olderEntry,
        ]),
      );
    const rendered = renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();
    expect(await screen.findByText("v4")).toBeVisible();

    rendered.rerender(
      <SequenceHistorySheet
        view={{
          ...view(),
          campaignLockVersion: "5",
          currentVersionId: nextVersionId,
        }}
      />,
    );

    expect(await screen.findByText("v5")).toBeVisible();
    expect(actions.loadCampaignSequenceHistoryAction).toHaveBeenCalledTimes(2);
    const rows = screen.getAllByRole("listitem");
    expect(
      within(rows[0]!).getByText(sequence.history.row.current),
    ).toBeVisible();
    expect(
      within(rows[1]!).queryByText(sequence.history.row.current),
    ).not.toBeInTheDocument();
  });

  it("marks the version a live campaign launched", async () => {
    actions.loadCampaignSequenceHistoryAction.mockResolvedValue(
      loaded([entry({ isLaunched: true }), olderEntry]),
    );
    renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();

    const rows = await screen.findAllByRole("listitem");
    expect(
      within(rows[0]!).getByText(sequence.history.row.launched),
    ).toBeVisible();
  });

  // The current copy has nothing to restore to: writing it again would produce
  // a version identical to the one the campaign is already on.
  it("offers no restore on the version the campaign is already on", async () => {
    renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();

    expect(
      await screen.findByRole("button", { name: "Restore v3" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Restore v4" }),
    ).not.toBeInTheDocument();
  });

  it("says when older versions were left behind", async () => {
    actions.loadCampaignSequenceHistoryAction.mockResolvedValue(
      loaded([entry(), olderEntry], true),
    );
    renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();

    expect(
      await screen.findByText(
        "Showing the 50 most recent versions. Older ones are still stored.",
      ),
    ).toBeVisible();
  });

  it("reports a history it could not read, and describes no version", async () => {
    actions.loadCampaignSequenceHistoryAction.mockResolvedValue({
      code: "unavailable",
      status: "error",
    });
    renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      sequence.history.unavailable,
    );
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("says plainly when a Role has no versions at all", async () => {
    actions.loadCampaignSequenceHistoryAction.mockResolvedValue(loaded([]));
    renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();

    expect(await screen.findByText(sequence.history.empty)).toBeVisible();
  });
});

// SC21. A version is readable from the list, exactly as it was written.
describe("reading a stored version", () => {
  it("shows a version's steps and copy read-only, and hides them again", async () => {
    renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();

    fireEvent.click(await screen.findByRole("button", { name: "View v3" }));
    const reading = await screen.findByRole("group", {
      name: "Version 3, read-only",
    });
    expect(within(reading).getByText("Step 1 · day 0")).toBeVisible();
    expect(within(reading).getByText("Subject: quick one")).toBeVisible();
    expect(within(reading).getByText("Body of step 1.")).toBeVisible();
    // Only the first email carries a subject; the follow-ups reply on its
    // thread, so the reading says that rather than showing a blank.
    expect(
      within(reading).getByText(sequence.history.version.inheritedSubject),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Hide v3" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("group", { name: "Version 3, read-only" }),
      ).not.toBeInTheDocument(),
    );
  });
});

// SC22. Restoring appends and clears the review tick, and both are said before
// anything is written.
describe("restoring a version", () => {
  it("warns that restoring appends and clears the review before confirming", async () => {
    renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();

    fireEvent.click(await screen.findByRole("button", { name: "Restore v3" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Restore version 3?",
    });
    expect(
      within(dialog).getByText(
        "Restoring does not rewind. It writes version 3's copy as a new version on top of the current one, and every earlier version stays exactly where it is.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByText(sequence.history.restore.clearsReview),
    ).toBeVisible();
    expect(actions.restoreCampaignSequenceVersionAction).not.toHaveBeenCalled();
  });

  it("posts which version to restore, and never what it said", async () => {
    actions.restoreCampaignSequenceVersionAction.mockResolvedValue({
      code: "saved",
      origin: "restored",
      status: "success",
      versionNumber: 5,
    });
    renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();

    fireEvent.click(await screen.findByRole("button", { name: "Restore v3" }));
    fireEvent.click(
      screen.getByRole("button", { name: sequence.history.restore.confirm }),
    );

    await waitFor(() =>
      expect(actions.restoreCampaignSequenceVersionAction).toHaveBeenCalled(),
    );
    const posted =
      actions.restoreCampaignSequenceVersionAction.mock.calls[0]?.[1];
    expect(posted?.get("versionId")).toBe(olderVersionId);
    expect(posted?.get("currentVersionId")).toBe(versionId);
    expect(posted?.get("lockVersion")).toBe("4");
    expect(posted?.get("roleId")).toBe(roleId);
    expect(posted?.get("steps")).toBeNull();

    expect(
      await screen.findByText(
        "Restored as version 5. The client review tick is cleared until someone reviews this version.",
      ),
    ).toBeVisible();
  });

  // A live campaign is sending the version it launched, so its copy cannot
  // change. The confirmation says so rather than offering a button whose only
  // outcome is a refusal.
  it("refuses to offer a restore while the campaign is live", async () => {
    renderWithIntl(
      <SequenceHistorySheet
        view={view({
          kind: "live",
          launchedAt: "2026-09-03T09:00:00.000Z",
          stepCount: 2,
          versionNumber: 4,
        })}
      />,
    );
    await openHistory();

    fireEvent.click(await screen.findByRole("button", { name: "Restore v3" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Restore version 3?",
    });
    expect(
      within(dialog).getByText(sequence.history.restore.launched),
    ).toBeVisible();
    expect(
      within(dialog).queryByRole("button", {
        name: sequence.history.restore.confirm,
      }),
    ).not.toBeInTheDocument();
  });

  it("names whoever saved first when the pointer moved under the sheet", async () => {
    actions.restoreCampaignSequenceVersionAction.mockResolvedValue({
      authorName: "Dana Osei",
      code: "conflict",
      status: "error",
    });
    renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();

    fireEvent.click(await screen.findByRole("button", { name: "Restore v3" }));
    fireEvent.click(
      screen.getByRole("button", { name: sequence.history.restore.confirm }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Dana Osei saved a change while this was open.",
    );
  });

  it("says why a version with no copy stored against it cannot be restored", async () => {
    actions.restoreCampaignSequenceVersionAction.mockResolvedValue({
      code: "restore-source-empty",
      status: "error",
    });
    renderWithIntl(<SequenceHistorySheet view={view()} />);
    await openHistory();

    fireEvent.click(await screen.findByRole("button", { name: "Restore v3" }));
    fireEvent.click(
      screen.getByRole("button", { name: sequence.history.restore.confirm }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      sequence.history.feedback.sourceEmpty,
    );
  });
});
