import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createHeyReachExportAction: vi.fn(),
  loadHeyReachExportPreviewAction: vi.fn(),
  router: { prefetch: vi.fn(), refresh: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/roles/00000000-0000-4000-8000-000000000301/outreach",
  useRouter: () => mocks.router,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/features/outreach/heyreach-export-actions", () => ({
  createHeyReachExportAction: mocks.createHeyReachExportAction,
}));
vi.mock("@/features/outreach/heyreach-export-preview-actions", () => ({
  loadHeyReachExportPreviewAction: mocks.loadHeyReachExportPreviewAction,
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  memberFixture,
  membersNow,
  membersSnapshot,
} from "@/test/members-fixture";
import { toMembersView, type MembersView } from "../members-view-model";
import { ExportsDisclosure } from "./exports-disclosure";
import { MembersRefreshProvider } from "./members-refresher";

const members = englishMessages.Product.Outreach.members;
const copy = members.export;
const campaignLabel = "Export 1 LinkedIn-only candidate to HeyReach";
const exportId = "00000000-0000-4000-8000-000000000903";

const linkedinOnly = memberFixture(1, {
  fullName: "Dana Fischer",
  linkedinOnlyAt: new Date("2026-09-07T11:50:00.000Z"),
  status: "linkedin_only",
});

function view(overrides: Partial<MembersView> = {}): MembersView {
  return {
    ...toMembersView(
      membersSnapshot([linkedinOnly]),
      { outcome: "unavailable" },
      membersNow,
      null,
    ),
    exports: {
      status: "available",
      value: [
        {
          createdAt: "2026-09-04T15:00:00.000Z",
          createdByName: "Sam Whitfield",
          id: exportId,
          rowCount: 6,
        },
      ],
    },
    ...overrides,
  };
}

function render(overrides: Partial<MembersView> = {}) {
  const current = view(overrides);
  renderWithIntl(
    <MembersRefreshProvider pendingMembers={false}>
      <ExportsDisclosure view={current} />
    </MembersRefreshProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: members.exports }));
  return current;
}

beforeEach(() => {
  mocks.createHeyReachExportAction.mockReset();
  mocks.loadHeyReachExportPreviewAction.mockReset();
  mocks.loadHeyReachExportPreviewAction.mockResolvedValue({
    outcome: "unavailable",
  });
});

// `screens.md` PS37. An export is a stored record rather than a transient
// download, so the file stays reachable long after the sheet that wrote it.
describe("the Exports disclosure", () => {
  it("offers the original file for every stored export", () => {
    const current = render();

    expect(screen.getByText("6 candidates exported")).toBeVisible();
    expect(
      screen.getByText("Sep 4, 2026, 3:00 PM UTC · by Sam Whitfield"),
    ).toBeVisible();
    // The route serves the stored artifact; re-requesting it writes nothing.
    expect(
      screen.getByRole("link", {
        name: "Download the export of Sep 4, 2026, 3:00 PM",
      }),
    ).toHaveAttribute(
      "href",
      `/roles/${current.roleId}/outreach/exports/${exportId}`,
    );
  });

  it("says when a Role has never exported", () => {
    render({ exports: { status: "available", value: [] } });

    expect(screen.getByText(members.noExports)).toBeVisible();
    expect(screen.queryByRole("link", { name: /^Download/u })).toBeNull();
  });

  // A refused read is not an empty history: the disclosure says so and offers
  // the retry rather than implying nothing was ever exported.
  it("distinguishes a refused read from an empty history", () => {
    render({ exports: { status: "unavailable" } });

    expect(screen.getByText(members.exportsUnavailable)).toBeVisible();
    expect(screen.queryByText(members.noExports)).toBeNull();
    expect(screen.getByRole("button", { name: members.retry })).toBeVisible();
  });

  it("opens the campaign-wide sheet from the disclosure", async () => {
    const current = render();

    fireEvent.click(screen.getByRole("button", { name: campaignLabel }));
    const sheet = await screen.findByRole("dialog");
    expect(
      within(sheet).getByRole("heading", { name: copy.title }),
    ).toBeVisible();
    expect(mocks.loadHeyReachExportPreviewAction).toHaveBeenCalledWith({
      roleId: current.roleId,
      scope: { kind: "campaign" },
    });
  });

  // A Role that never had a LinkedIn-only member has no export to offer, and
  // the sheet's "already been exported" would be the wrong sentence for it.
  it("offers no new export when nobody is LinkedIn-only, and keeps the history", () => {
    const eligible = toMembersView(
      membersSnapshot([memberFixture(2, { status: "email_eligible" })]),
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    renderWithIntl(
      <MembersRefreshProvider pendingMembers={false}>
        <ExportsDisclosure view={{ ...eligible, exports: view().exports }} />
      </MembersRefreshProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: members.exports }));

    expect(
      screen.queryByRole("button", {
        name: /LinkedIn-only candidates to HeyReach/u,
      }),
    ).toBeNull();
    expect(
      screen.getByRole("link", {
        name: "Download the export of Sep 4, 2026, 3:00 PM",
      }),
    ).toBeVisible();
  });

  // Nothing new can be exported for an archived Role, but what it already
  // wrote stays authorized and downloadable.
  it("retains downloads on an archived Role and offers no new export", () => {
    render({ archived: true });

    expect(
      screen.getByRole("link", {
        name: "Download the export of Sep 4, 2026, 3:00 PM",
      }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: campaignLabel })).toBeNull();
  });
});
