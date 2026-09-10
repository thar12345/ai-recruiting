import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createHeyReachExportAction: vi.fn(),
  dismissMembersBatchAction: vi.fn(),
  retryEnrichmentBatchAction: vi.fn(),
  loadHeyReachExportPreviewAction: vi.fn(),
  loadReadyPoolAction: vi.fn(),
  publishCampaignMembersAction: vi.fn(),
  router: { prefetch: vi.fn(), refresh: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/roles/00000000-0000-4000-8000-000000000301/outreach",
  useRouter: () => mocks.router,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/features/outreach/members-actions", () => ({
  dismissMembersBatchAction: mocks.dismissMembersBatchAction,
  publishCampaignMembersAction: mocks.publishCampaignMembersAction,
}));
// MembersCard mounts the Publish entry, which reaches a server-only action at
// import time regardless of the gate these cases render.
// MembersCard reaches the batch Retry control, whose action module is
// server-only and is resolved at import regardless of what these cases render.
vi.mock("@/features/outreach/enrichment-actions", () => ({
  retryEnrichmentBatchAction: mocks.retryEnrichmentBatchAction,
}));
vi.mock("@/features/outreach/publish-selection-actions", () => ({
  loadReadyPoolAction: mocks.loadReadyPoolAction,
}));
vi.mock("@/features/outreach/heyreach-export-actions", () => ({
  createHeyReachExportAction: mocks.createHeyReachExportAction,
}));
vi.mock("@/features/outreach/heyreach-export-preview-actions", () => ({
  loadHeyReachExportPreviewAction: mocks.loadHeyReachExportPreviewAction,
}));
vi.mock("@/features/outreach/member-sending-control-actions", () => ({
  stopEnrollmentAction: vi.fn(),
  resumeEnrollmentAction: vi.fn(),
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  memberFixture,
  membersNow,
  membersRoleId,
  membersSnapshot,
} from "@/test/members-fixture";
import { toMembersView, type MembersView } from "../members-view-model";
import { MembersCard } from "./members-card";

const members = englishMessages.Product.Outreach.members;
const copy = members.export;
const campaignLabel = (count: number) =>
  `Export ${count} LinkedIn-only ${count === 1 ? "candidate" : "candidates"} to HeyReach`;
const linkedinOnly = memberFixture(1, {
  fullName: "Dana Fischer",
  linkedinOnlyAt: new Date("2026-09-07T11:50:00.000Z"),
  status: "linkedin_only",
});
const bounced = memberFixture(2, {
  blockedReason: "email_bounced",
  fullName: "Ravi Menon",
  status: "blocked",
});
const eligible = memberFixture(3, {
  fullName: "Priya Raman",
  status: "email_eligible",
});

function render(
  rows = [linkedinOnly, bounced, eligible],
  overrides: Partial<MembersView> = {},
) {
  const view: MembersView = {
    ...toMembersView(
      membersSnapshot(rows),
      { outcome: "unavailable" },
      membersNow,
      null,
    ),
    ...overrides,
  };
  renderWithIntl(<MembersCard data={{ status: "ready", view }} gate="open" />);
  return view;
}

function row(name: string): HTMLElement {
  return screen.getByRole("row", { name: new RegExp(name, "u") });
}

beforeEach(() => {
  mocks.createHeyReachExportAction.mockReset();
  mocks.loadHeyReachExportPreviewAction.mockReset();
  mocks.loadHeyReachExportPreviewAction.mockResolvedValue({
    outcome: "unavailable",
  });
});

// `screens.md` §E. The sheet is reached from the header, the batch summary and
// a row, and each entry point says which people it is about.
describe("the campaign-wide entry point", () => {
  it("renders the exact one-member campaign count", () => {
    render();

    expect(
      screen.getAllByRole("button", { name: campaignLabel(1) })[0],
    ).toBeVisible();
  });

  it("renders the exact many-member campaign count", () => {
    render([
      linkedinOnly,
      memberFixture(4, { status: "linkedin_only" }),
      memberFixture(5, { status: "linkedin_only" }),
    ]);

    expect(
      screen.getAllByRole("button", { name: campaignLabel(3) })[0],
    ).toBeVisible();
  });

  it("offers none when nobody is LinkedIn-only", () => {
    render([eligible]);

    expect(
      screen.queryByRole("button", {
        name: /LinkedIn-only candidates to HeyReach/u,
      }),
    ).toBeNull();
  });

  // Nothing new can be exported for an archived Role.
  it("offers none on an archived Role", () => {
    render([linkedinOnly], { archived: true });

    expect(screen.queryByRole("button", { name: campaignLabel(1) })).toBeNull();
    expect(screen.queryByRole("button", { name: copy.openBatch })).toBeNull();
    expect(screen.queryByRole("button", { name: copy.openMember })).toBeNull();
  });
});

describe("the batch entry point", () => {
  it("offers the batch its own export when it published LinkedIn-only people", () => {
    render();

    expect(screen.getByRole("button", { name: copy.openBatch })).toBeVisible();
  });

  // The Batches disclosure is a record of what was published, not a second
  // place to act. Exactly one batch export exists per batch, in the summary.
  it("offers exactly one batch export even with the Batches record expanded", async () => {
    render();

    fireEvent.click(screen.getByRole("button", { name: members.batches }));
    await screen.findByRole("button", { name: members.dismissBatch });

    expect(
      screen.getAllByRole("button", { name: copy.openBatch }),
    ).toHaveLength(1);
  });

  it("offers none for a batch with nobody LinkedIn-only", () => {
    render([eligible]);

    expect(screen.queryByRole("button", { name: copy.openBatch })).toBeNull();
  });
});

// PS26/PS32. A bounced member never joins the automatic population, so the row
// is where that decision is taken, one person at a time.
describe("the row entry points", () => {
  it("offers a LinkedIn-only row an export and a bounced row a decision", () => {
    render();

    expect(
      within(row("Dana Fischer")).getByRole("button", {
        name: copy.openMember,
      }),
    ).toBeVisible();
    // Deliberately different words from PS26: this person was reachable once.
    expect(
      within(row("Ravi Menon")).getByRole("button", { name: copy.openBounced }),
    ).toBeVisible();
    expect(
      within(row("Ravi Menon")).queryByRole("button", {
        name: copy.openMember,
      }),
    ).toBeNull();
  });

  it("offers no export to a row that is neither LinkedIn-only nor bounced", () => {
    render();

    expect(
      within(row("Priya Raman")).queryByRole("button", { name: /Export|Add/u }),
    ).toBeNull();
  });

  it("says when a row already has an export rather than offering another", () => {
    const latestExportId = "00000000-0000-4000-8000-000000000901";
    render([
      {
        ...linkedinOnly,
        exportId: latestExportId,
        exportedAt: new Date("2026-09-04T15:00:00.000Z"),
      },
      {
        ...bounced,
        exportId: "00000000-0000-4000-8000-000000000902",
        exportedAt: new Date("2026-09-04T15:00:00.000Z"),
      },
    ]);

    for (const name of ["Dana Fischer", "Ravi Menon"]) {
      expect(
        within(row(name)).getByText("Exported to HeyReach Sep 4, 2026"),
      ).toBeVisible();
      expect(
        within(row(name)).queryByRole("button", { name: /Export|Add/u }),
      ).toBeNull();
    }
    expect(
      within(row("Dana Fischer")).getByRole("link", {
        name: copy.downloadMember,
      }),
    ).toHaveAttribute(
      "href",
      `/roles/${membersRoleId}/outreach/exports/${latestExportId}`,
    );
    expect(
      within(row("Ravi Menon")).queryByRole("link", {
        name: copy.downloadMember,
      }),
    ).toBeNull();
  });

  it("does not render a download without exact persisted export lineage", () => {
    render([
      {
        ...linkedinOnly,
        exportedAt: new Date("2026-09-04T15:00:00.000Z"),
      },
    ]);

    expect(
      within(row("Dana Fischer")).queryByRole("link", {
        name: copy.downloadMember,
      }),
    ).toBeNull();
  });

  // The single-member command is scoped to that one person: a bounced member is
  // never swept into a campaign or batch population by opening this sheet.
  it("scopes a bounced row's sheet to that membership alone", async () => {
    render();

    fireEvent.click(
      within(row("Ravi Menon")).getByRole("button", {
        name: copy.openBounced,
      }),
    );
    await screen.findByRole("dialog");

    await waitFor(() =>
      expect(mocks.loadHeyReachExportPreviewAction).toHaveBeenCalledWith({
        roleId: membersRoleId,
        scope: { kind: "member", membershipId: bounced.membershipId },
      }),
    );
  });
});
