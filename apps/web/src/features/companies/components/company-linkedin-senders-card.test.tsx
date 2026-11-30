import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";
import englishMessages from "../../../../messages/en.json";

const mocks = vi.hoisted(() => ({ change: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("@/features/companies/company-linkedin-incident-actions", () => ({
  changeLinkedInSenderIncidentOwnerAction: mocks.change,
}));

import type {
  CompanyLinkedInIncidentCardItem,
  CompanyLinkedInIncidentsView,
} from "@/features/companies/company-linkedin-incident-data";
import { CompanyLinkedInSendersCard } from "./company-linkedin-senders-card";

const copy = englishMessages.Product.Companies.linkedinSenders;
const viewer = "00000000-0000-4000-8000-000000000101";
const owner = "00000000-0000-4000-8000-000000000102";
const other = "00000000-0000-4000-8000-000000000103";
const roleId = "00000000-0000-4000-8000-000000000401";
const senderAccountId = "00000000-0000-4000-8000-000000000601";
const incidentId = "00000000-0000-4000-8000-000000000501";

function incident(
  overrides: Partial<CompanyLinkedInIncidentCardItem> = {},
): CompanyLinkedInIncidentCardItem {
  return {
    incidentId,
    episode: 1,
    senderAccountId,
    senderFullName: "Jane Hiring",
    openedAt: "2025-12-31T09:00:00.000Z",
    ownerMemberId: owner,
    ownerName: "Riley CPL",
    ownerAuthorized: true,
    ownerLockVersion: 3,
    viewerIsOwner: false,
    affectedRoles: [{ roleId, title: "Staff Engineer", current: true }],
    affectedRolesTruncated: false,
    reconnectRoleId: roleId,
    ...overrides,
  };
}

function view(
  overrides: Partial<CompanyLinkedInIncidentsView> = {},
): CompanyLinkedInIncidentsView {
  return {
    companyId: "00000000-0000-4000-8000-000000000301",
    companyName: "Warp",
    viewerMemberId: viewer,
    incidents: [incident()],
    incidentsTruncated: false,
    eligibleMembers: [
      { id: viewer, displayName: "Sam" },
      { id: owner, displayName: "Riley CPL" },
      { id: other, displayName: "Alex" },
    ],
    eligibleMembersTruncated: false,
    ...overrides,
  };
}

function openDialog() {
  fireEvent.click(
    screen.getByRole("button", { name: copy.ownerChange.trigger }),
  );
  return screen.getByRole("dialog");
}

describe("CompanyLinkedInSendersCard", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("names the sender, owner, affected Roles and the reconnect destination", () => {
    renderWithIntl(<CompanyLinkedInSendersCard view={view()} />);
    expect(document.getElementById("linkedin-senders")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Jane Hiring" })).toBeVisible();
    expect(screen.getByText(copy.disconnected)).toBeVisible();
    expect(screen.getByText("Owner: Riley CPL")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${roleId}/outreach`);
    expect(screen.getByText(copy.roleCurrent)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Reconnect from Staff Engineer" }),
    ).toHaveAttribute(
      "href",
      `/roles/${roleId}/outreach?linkedinReconnect=${senderAccountId}#linkedin-setup`,
    );
    expect(screen.queryByText(copy.needsHandoff.title)).not.toBeInTheDocument();
  });

  it("titles the card with a level-two heading above each sender's level three", () => {
    renderWithIntl(<CompanyLinkedInSendersCard view={view()} />);
    expect(
      screen.getByRole("heading", { level: 2, name: copy.title }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 3, name: "Jane Hiring" }),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: copy.title })).toBeVisible();
  });

  it("says the chosen Member already owns it without announcing a change", async () => {
    mocks.change.mockResolvedValueOnce({
      status: "unchanged",
      ownerMemberId: viewer,
      ownerLockVersion: 3,
    });
    renderWithIntl(<CompanyLinkedInSendersCard view={view()} />);
    const dialog = openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: copy.ownerChange.confirmClaim,
      }),
    );
    expect(
      await within(dialog).findByText(
        "Sam is already the owner. Nothing changed.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText(copy.ownerChange.success.claimed),
    ).not.toBeInTheDocument();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("keeps the item and moves focus to it after a confirmed change and refresh", async () => {
    mocks.change.mockResolvedValueOnce({
      status: "success",
      outcome: "claimed",
      ownerMemberId: viewer,
      ownerLockVersion: 4,
    });
    const rendered = renderWithIntl(
      <CompanyLinkedInSendersCard view={view()} />,
    );
    const dialog = openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: copy.ownerChange.confirmClaim,
      }),
    );
    await screen.findByText(copy.ownerChange.success.claimed);
    rendered.rerender(
      <CompanyLinkedInSendersCard
        view={view({
          incidents: [
            incident({
              ownerMemberId: viewer,
              ownerName: "Sam",
              viewerIsOwner: true,
              ownerLockVersion: 4,
            }),
          ],
        })}
      />,
    );
    expect(screen.getByText(copy.ownerChange.success.claimed)).toBeVisible();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 3, name: "Jane Hiring" }),
      ).toHaveFocus(),
    );
  });

  it("flags an owner who lost access without clearing them", () => {
    renderWithIntl(
      <CompanyLinkedInSendersCard
        view={view({ incidents: [incident({ ownerAuthorized: false })] })}
      />,
    );
    expect(screen.getByText(copy.needsHandoff.title)).toBeVisible();
    expect(screen.getByText("Owner: Riley CPL")).toBeVisible();
  });

  it("says plainly when no active Role can send the reconnection link", () => {
    renderWithIntl(
      <CompanyLinkedInSendersCard
        view={view({
          incidents: [incident({ reconnectRoleId: null, affectedRoles: [] })],
        })}
      />,
    );
    expect(screen.getByText(copy.reconnectNoRole)).toBeVisible();
    expect(screen.getByText(copy.noRoles)).toBeVisible();
    expect(
      screen.queryByRole("link", { name: copy.reconnect }),
    ).not.toBeInTheDocument();
  });

  it("states that ownership grants no sending authority and clears no holds", () => {
    renderWithIntl(<CompanyLinkedInSendersCard view={view()} />);
    const dialog = openDialog();
    expect(
      within(dialog).getByText(copy.ownerChange.noAuthority),
    ).toBeVisible();
    expect(within(dialog).getByText("Current owner: Riley CPL")).toBeVisible();
  });

  it("claims with the shown lock version and announces only a confirmed change", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.change.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    renderWithIntl(<CompanyLinkedInSendersCard view={view()} />);
    const dialog = openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: copy.ownerChange.confirmClaim,
      }),
    );
    await waitFor(() => expect(mocks.change).toHaveBeenCalledOnce());
    const posted = mocks.change.mock.calls[0]?.[1] as FormData;
    expect(Object.fromEntries(posted.entries())).toEqual({
      incidentId,
      targetMemberId: viewer,
      expectedOwnerLockVersion: "3",
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
    });
    // Still pending: the old owner stays on screen and nothing claims success.
    expect(screen.getByText("Owner: Riley CPL")).toBeVisible();
    expect(
      screen.queryByText(copy.ownerChange.success.claimed),
    ).not.toBeInTheDocument();

    settle({
      status: "success",
      outcome: "claimed",
      ownerMemberId: viewer,
      ownerLockVersion: 4,
    });
    expect(
      await screen.findByText(copy.ownerChange.success.claimed),
    ).toBeVisible();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("shows who holds the incident after a stale decision and offers a refresh", async () => {
    mocks.change.mockResolvedValueOnce({
      status: "error",
      code: "conflict",
      ownerMemberId: other,
      ownerLockVersion: 4,
    });
    renderWithIntl(<CompanyLinkedInSendersCard view={view()} />);
    const dialog = openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: copy.ownerChange.confirmClaim,
      }),
    );
    expect(
      await within(dialog).findByText(copy.ownerChange.errors.conflict),
    ).toBeVisible();
    expect(within(dialog).getByText("The owner is now Alex.")).toBeVisible();
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.ownerChange.refresh }),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.getByText("Owner: Riley CPL")).toBeVisible();
  });

  it.each([
    "forbidden",
    "not_found",
    "resolved",
    "target_ineligible",
    "invalid",
    "unavailable",
  ] as const)("renders the %s refusal by name", async (code) => {
    mocks.change.mockResolvedValueOnce({ status: "error", code });
    renderWithIntl(<CompanyLinkedInSendersCard view={view()} />);
    const dialog = openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: copy.ownerChange.confirmClaim,
      }),
    );
    expect(
      await within(dialog).findByText(copy.ownerChange.errors[code]),
    ).toBeVisible();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("offers reassignment only when the viewer already owns it", () => {
    renderWithIntl(
      <CompanyLinkedInSendersCard
        view={view({
          incidents: [incident({ ownerMemberId: viewer, viewerIsOwner: true })],
        })}
      />,
    );
    expect(screen.getByText(copy.ownerYou)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: copy.ownerChange.triggerReassign }),
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("button", {
        name: copy.ownerChange.confirmEmpty,
      }),
    ).toBeDisabled();
  });

  it("says when nobody else can take the incident", () => {
    renderWithIntl(
      <CompanyLinkedInSendersCard
        view={view({
          eligibleMembers: [{ id: owner, displayName: "Riley CPL" }],
        })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.ownerChange.triggerReassign }),
    );
    expect(
      within(screen.getByRole("dialog")).getByText(copy.ownerChange.noEligible),
    ).toBeVisible();
  });
});
