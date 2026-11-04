import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  router: { refresh: vi.fn(), prefetch: vi.fn() },
  acknowledgeBouncesAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => "/roles/00000000-0000-4000-8000-000000000301/outreach",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/features/outreach/members-actions", () => ({
  acknowledgeBouncesAction: mocks.acknowledgeBouncesAction,
  dismissMembersBatchAction: vi.fn(),
  publishCampaignMembersAction: vi.fn(),
}));
vi.mock("@/features/outreach/publish-selection-actions", () => ({
  loadReadyPoolAction: vi.fn(),
}));
vi.mock("@/features/outreach/heyreach-export-actions", () => ({
  createHeyReachExportAction: vi.fn(),
}));
vi.mock("@/features/outreach/heyreach-export-preview-actions", () => ({
  loadHeyReachExportPreviewAction: vi.fn(),
}));
vi.mock("@/features/outreach/enrichment-actions", () => ({
  retryEnrichmentBatchAction: vi.fn(),
}));
vi.mock("@/features/outreach/member-sending-control-actions", () => ({
  stopEnrollmentAction: vi.fn(),
  resumeEnrollmentAction: vi.fn(),
}));

import {
  memberFixture,
  membersBounceToken,
  membersNow,
  membersRoleId,
  membersSnapshot,
} from "@/test/members-fixture";
import { renderWithIntl } from "@/test/render-with-intl";
import { toMembersView, type MembersData } from "../members-view-model";
import { MembersCard } from "./members-card";

const bounced = (index: number) =>
  memberFixture(index, { status: "blocked", blockedReason: "email_bounced" });

function data(
  rows = [bounced(1), bounced(2)],
  options: Readonly<{ archived?: boolean; acknowledged?: boolean }> = {},
): MembersData {
  const snapshot = membersSnapshot(
    rows,
    options.acknowledged
      ? {
          bounceAcknowledgement: {
            kind: "available",
            value: {
              acknowledgedCount: rows.length,
              unacknowledgedCount: 0,
              token: null,
            },
          },
        }
      : {},
  );
  const view = toMembersView(
    {
      ...snapshot,
      base: {
        ...snapshot.base,
        campaignStatus: "launched",
        roleArchived: options.archived ?? false,
      },
    },
    { outcome: "unavailable" },
    membersNow,
    null,
  );
  return { status: "ready", view };
}

const acknowledge = () =>
  screen.getByRole("button", { name: "Acknowledge bounces" });

describe("Members Attention acknowledgement", () => {
  beforeEach(() => {
    mocks.acknowledgeBouncesAction.mockReset();
    mocks.acknowledgeBouncesAction.mockResolvedValue({ status: "success" });
  });

  it("puts a labelled, focusable control on the Attention tag for bounces only", () => {
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    expect(screen.getByText("Attention")).toBeVisible();
    const control = acknowledge();
    expect(control.tagName).toBe("BUTTON");
    expect(control).toHaveAttribute("type", "submit");
    expect(control).toBeEnabled();
    act(() => control.focus());
    expect(control).toHaveFocus();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it.each([
    [
      "a blocked member",
      [
        bounced(1),
        memberFixture(2, { status: "blocked", blockedReason: "suppressed" }),
      ],
    ],
  ])("keeps Attention without a control alongside %s", (_, rows) => {
    renderWithIntl(<MembersCard data={data(rows)} gate="open" />);
    expect(screen.getByText("Attention")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Acknowledge bounces" }),
    ).not.toBeInTheDocument();
  });

  it("falls through to In Outreach once the bounces are acknowledged", () => {
    renderWithIntl(
      <MembersCard
        data={data(undefined, { acknowledged: true })}
        gate="open"
      />,
    );
    expect(screen.queryByText("Attention")).not.toBeInTheDocument();
    expect(screen.getByText("In Outreach")).toBeVisible();
  });

  it("offers no control on an archived Role", () => {
    renderWithIntl(
      <MembersCard data={data(undefined, { archived: true })} gate="open" />,
    );
    expect(
      screen.queryByRole("button", { name: "Acknowledge bounces" }),
    ).not.toBeInTheDocument();
  });

  it("submits exactly the rendered Role and token, shows pending, then focuses the heading and announces", async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocks.acknowledgeBouncesAction.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    renderWithIntl(<MembersCard data={data()} gate="open" />);
    fireEvent.click(acknowledge());
    const pending = await screen.findByRole("button", {
      name: "Acknowledging bounces…",
    });
    expect(pending).toBeDisabled();
    expect(pending.closest("form")).toHaveAttribute("aria-busy", "true");
    const posted = mocks.acknowledgeBouncesAction.mock.calls[0]?.[1];
    expect(posted).toBeInstanceOf(FormData);
    expect(Array.from(posted.entries())).toEqual([
      ["roleId", membersRoleId],
      ["token", membersBounceToken],
    ]);
    await act(async () => resolve({ status: "success" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Members" })).toHaveFocus(),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Bounces acknowledged. The tag returns if another email bounces.",
    );
  });

  it.each([
    [
      "unavailable",
      "The bounces could not be acknowledged. Try again; nothing changed.",
    ],
    [
      "stale",
      "Something changed since this page loaded. Review the refreshed members, then acknowledge again.",
    ],
    [
      "actor_forbidden",
      "Your membership could not be confirmed. Reload the page.",
    ],
  ])(
    "keeps the tag and its control with an inline %s failure",
    async (code, message) => {
      mocks.acknowledgeBouncesAction.mockResolvedValue({
        status: "error",
        code,
      });
      renderWithIntl(<MembersCard data={data()} gate="open" />);
      fireEvent.click(acknowledge());
      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(screen.getByText("Attention")).toBeVisible();
      expect(acknowledge()).toBeEnabled();
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    },
  );
});
