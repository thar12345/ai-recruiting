import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import type {
  ClientMailboxesData,
  PublicMailboxInvitationData,
} from "../client-mailbox-view";
const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  create: vi.fn(),
  mutate: vi.fn(),
  request: vi.fn(),
  remediation: vi.fn(),
}));
vi.mock("@/features/outreach/sending-actions", () => ({
  addRoleSendingMailboxAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("../client-mailbox-actions", () => ({
  createClientMailboxInvitationAction: mocks.create,
  mutateClientMailboxAction: mocks.mutate,
  loadClientMailboxRemediationAction: mocks.remediation,
}));
vi.mock("../public-mailbox-actions", () => ({
  requestPublicMailboxConnectionAction: mocks.request,
}));
import { ClientMailboxRemediation } from "./client-mailbox-remediation";
import {
  ConnectClientEmailDialog,
  RoleAddMailboxDialog,
} from "./client-mailbox-dialogs";
import { ClientMailboxInventory } from "./client-mailbox-card";
import { PublicMailboxConnection } from "./public-mailbox-connection";
const copy = englishMessages.Product.Outreach.clientMailbox;
const publicCopy = englishMessages.Product.MailboxConnection;
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
function inventory(): ClientMailboxesData {
  return {
    status: "ready",
    view: {
      outcome: "loaded",
      companyId: id,
      roleId: id,
      mailboxes: [
        {
          id,
          email: "jamie@example.test",
          roleId: other,
          roleTitle: "Previous Role",
          lockVersion: 3,
          status: "connected",
        },
      ],
      invitations: [],
    },
  };
}
function invitation(
  status: Extract<
    PublicMailboxInvitationData,
    { status: "ready" }
  >["view"]["status"] = "pending",
): PublicMailboxInvitationData {
  return {
    status: "ready",
    view: {
      outcome: "loaded",
      companyName: "Example Company",
      roleTitle: "Example Role",
      email: "jamie@example.test",
      expiresAt: "2026-11-22T00:00:00Z",
      status,
      authorizationUrl: null,
      remediationRequired: false,
    },
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.create.mockResolvedValue({
    status: "success",
    connectionPath: `/connect/email/${"c".repeat(43)}`,
    adminHelpPath: `/connect/email/admin/${"a".repeat(43)}`,
  });
  mocks.mutate.mockResolvedValue({ status: "success" });
  mocks.request.mockResolvedValue({ status: "pending" });
});
describe("CPL client mailbox management", () => {
  it("makes the shared daily cap and separate launch explicit", () => {
    renderWithIntl(<ClientMailboxInventory data={inventory()} />);
    expect(screen.getByText(copy.limit)).toBeVisible();
    expect(screen.getByText(copy.noAutomaticSending)).toBeVisible();
    expect(screen.getByText("Previous Role")).toBeVisible();
  });
  it("creates separate copyable owner and admin capabilities", async () => {
    renderWithIntl(
      <ConnectClientEmailDialog scope={{ companyId: id, roleId: null }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.connectEmail }));
    fireEvent.change(screen.getByLabelText(copy.email), {
      target: { value: "jamie@example.test" },
    });
    fireEvent.change(screen.getByLabelText(copy.firstName), {
      target: { value: "Jamie" },
    });
    fireEvent.change(screen.getByLabelText(copy.lastName), {
      target: { value: "Example" },
    });
    fireEvent.change(screen.getByLabelText(copy.senderTitle), {
      target: { value: "Founder" },
    });
    fireEvent.click(screen.getByRole("button", { name: copy.create }));
    await waitFor(() =>
      expect(screen.getByLabelText(copy.connectionLink)).toBeVisible(),
    );
    expect(screen.getByLabelText(copy.adminLink)).toHaveValue(
      `${location.origin}/connect/email/admin/${"a".repeat(43)}`,
    );
    const posted = mocks.create.mock.calls[0]?.[1];
    expect(posted?.get("companyId")).toBe(id);
    expect(posted?.get("roleId")).toBe("");
    expect(posted?.get("idempotencyKey")).toMatch(/^[a-f0-9-]{36}$/u);
  });
  it("preserves invitation details after a refused request", async () => {
    mocks.create.mockResolvedValue({
      status: "error",
      code: "provider_unavailable",
    });
    renderWithIntl(
      <ConnectClientEmailDialog scope={{ companyId: id, roleId: null }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.connectEmail }));
    const fields = [
      [copy.email, "jamie@example.test"],
      [copy.firstName, "Jamie"],
      [copy.lastName, "Example"],
      [copy.senderTitle, "Founder"],
    ] as const;
    for (const [label, value] of fields) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: copy.create }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        copy.errors.provider_unavailable,
      ),
    );
    for (const [label, value] of fields) {
      expect(screen.getByLabelText(label)).toHaveValue(value);
    }
    expect(screen.getByRole("button", { name: copy.create })).toBeEnabled();
  });
  it("requires explicit follow-up choice and exact mailbox revision before reassignment", async () => {
    renderWithIntl(
      <ClientMailboxInventory
        data={inventory()}
        roles={[{ roleId: id, title: "Destination" }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.transfer }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(copy.assignDescription)).toBeVisible();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Destination" }));
    expect(
      within(dialog).getByRole("radio", {
        name: /Finish existing follow-ups/u,
      }),
    ).not.toBeChecked();
    fireEvent.click(
      within(dialog).getByRole("radio", { name: /Stop existing follow-ups/u }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: copy.confirm }));
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledOnce());
    const posted = mocks.mutate.mock.calls[0]?.[1];
    expect(posted?.get("action")).toBe("assign");
    expect(posted?.get("followupPolicy")).toBe("stop");
    expect(posted?.get("resourceId")).toBe(id);
    expect(posted?.get("expectedLockVersion")).toBe("3");
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("explains disconnect fencing before confirmation", async () => {
    renderWithIntl(<ClientMailboxInventory data={inventory()} />);
    fireEvent.click(screen.getByRole("button", { name: copy.disconnect }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(copy.disconnectDescription)).toBeVisible();
    expect(mocks.mutate).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: copy.confirm }));
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledOnce());
    expect(mocks.mutate.mock.calls[0]?.[1].get("action")).toBe("disconnect");
  });
  it("shows permission or conflict failures instead of a success", async () => {
    mocks.mutate.mockResolvedValue({ status: "error", code: "mailbox_in_use" });
    renderWithIntl(<ClientMailboxInventory data={inventory()} />);
    fireEvent.click(screen.getByRole("button", { name: copy.disconnect }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: copy.confirm }));
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        copy.errors.mailbox_in_use,
      ),
    );
    expect(
      within(dialog).getByRole("button", { name: copy.confirm }),
    ).toBeEnabled();
  });
  it("keeps unavailable inventory distinct from empty and offers refresh", () => {
    renderWithIntl(<ClientMailboxInventory data={{ status: "unavailable" }} />);
    expect(screen.getByText(copy.unavailable)).toBeVisible();
    expect(screen.queryByText(copy.empty)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.retry }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
  it("shows a disconnected inbox without suggesting it is available to assign", () => {
    const data = inventory();
    if (data.status !== "ready") throw new Error("fixture");
    renderWithIntl(
      <ClientMailboxInventory
        data={{
          ...data,
          view: {
            ...data.view,
            mailboxes: data.view.mailboxes.map((mailbox) => ({
              ...mailbox,
              status: "disconnected",
              roleId: null,
              roleTitle: null,
            })),
          },
        }}
      />,
    );
    expect(screen.getByText(copy.statuses.disconnected)).toBeVisible();
    expect(screen.getByText(copy.unassigned)).toHaveTextContent(
      "Not assigned to a role",
    );
    expect(
      screen.queryByRole("button", { name: copy.transfer }),
    ).not.toBeInTheDocument();
  });

  it("only offers connected unassigned inboxes and attaches the exact revision", async () => {
    const data = inventory();
    if (data.status !== "ready") throw new Error("fixture");
    renderWithIntl(
      <RoleAddMailboxDialog
        roleId={id}
        companySlug="example"
        domainName={null}
        data={{
          ...data,
          view: {
            ...data.view,
            mailboxes: [
              ...data.view.mailboxes,
              {
                id: "00000000-0000-4000-8000-000000000003",
                email: "available@example.test",
                roleId: null,
                roleTitle: null,
                status: "connected",
                lockVersion: 7,
              },
              {
                id: "00000000-0000-4000-8000-000000000004",
                email: "disconnected@example.test",
                roleId: null,
                roleTitle: null,
                status: "disconnected",
                lockVersion: 8,
              },
            ],
          },
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: englishMessages.Product.Outreach.sending.addMailbox.trigger,
      }),
    );
    expect(
      screen.getByRole("button", { name: copy.options.provisioned }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: copy.options.available }),
    );
    expect(screen.getByText("available@example.test")).toBeVisible();
    expect(screen.queryByText("jamie@example.test")).not.toBeInTheDocument();
    expect(
      screen.queryByText("disconnected@example.test"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.useInbox }));
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledOnce());
    const posted = mocks.mutate.mock.calls[0]?.[1];
    expect(posted?.get("action")).toBe("attach");
    expect(posted?.get("roleId")).toBe(id);
    expect(posted?.get("expectedLockVersion")).toBe("7");
    expect(posted?.has("followupPolicy")).toBe(false);
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("shows an empty available picker instead of offering another role's inbox", () => {
    renderWithIntl(
      <RoleAddMailboxDialog
        roleId={id}
        companySlug="example"
        domainName={null}
        data={inventory()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: englishMessages.Product.Outreach.sending.addMailbox.trigger,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.options.available }),
    );
    expect(screen.getByText(copy.availableEmpty)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: copy.useInbox }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: copy.manageCompany }),
    ).toHaveAttribute("href", "/companies/example");
  });
  it("requires a selected Company role and follow-up decision before moving a connected inbox", async () => {
    const data = inventory();
    if (data.status !== "ready") throw new Error("fixture");
    renderWithIntl(
      <ClientMailboxInventory
        data={{ ...data, view: { ...data.view, roleId: null } }}
        roles={[
          { roleId: other, title: "Previous Role" },
          { roleId: id, title: "New Role" },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.transfer }));
    const dialog = await screen.findByRole("dialog", {
      name: copy.assignTitle,
    });
    expect(
      within(dialog).queryByRole("radio", { name: "Previous Role" }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: copy.confirm }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("radio", { name: "New Role" }));
    fireEvent.click(
      within(dialog).getByRole("radio", {
        name: /Finish existing follow-ups/u,
      }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: copy.confirm }));
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledOnce());
    expect(mocks.mutate.mock.calls[0]?.[1].get("roleId")).toBe(id);
    expect(mocks.mutate.mock.calls[0]?.[1].get("followupPolicy")).toBe(
      "finish",
    );
    expect(mocks.request).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });
  it("fails closed when mailbox availability cannot be read", () => {
    renderWithIntl(
      <RoleAddMailboxDialog
        roleId={id}
        companySlug="example"
        domainName={null}
        data={{ status: "unavailable" }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: englishMessages.Product.Outreach.sending.addMailbox.trigger,
      }),
    );
    expect(
      screen.getByRole("button", { name: copy.options.connect }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: copy.options.available }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: copy.retry }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
  it("blocks cleanup until the provider sign-in URL expires and refreshes eligibility", async () => {
    const entry = {
      sessionId: other,
      observedEmail: null,
      reason: "connection_unconfirmed",
      createdAt: "2026-11-20T00:00:00Z",
      resolvedAt: null,
      canResolve: false,
    };
    mocks.remediation.mockResolvedValue({
      status: "ready",
      view: {
        outcome: "loaded",
        invitationId: id,
        lockVersion: 8,
        entries: [entry],
      },
    });
    renderWithIntl(
      <ClientMailboxRemediation companyId={id} roleId={id} invitationId={id} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.remediation.review }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.remediation.load }),
    );
    await waitFor(() =>
      expect(within(dialog).getByText(copy.remediation.waiting)).toBeVisible(),
    );
    expect(
      within(dialog).getByText(copy.remediation.unknownAccount),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("radio", { name: copy.remediation.removed }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      within(dialog).getByRole("button", { name: copy.remediation.resolve }),
    ).toBeDisabled();
    expect(mocks.mutate).not.toHaveBeenCalled();
    mocks.remediation.mockResolvedValue({
      status: "ready",
      view: {
        outcome: "loaded",
        invitationId: id,
        lockVersion: 8,
        entries: [{ ...entry, canResolve: true }],
      },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.remediation.load }),
    );
    await waitFor(() =>
      expect(
        within(dialog).queryByText(copy.remediation.waiting),
      ).not.toBeInTheDocument(),
    );
    expect(
      within(dialog).getByRole("radio", { name: copy.remediation.removed }),
    ).not.toHaveAttribute("aria-disabled", "true");
  });
  it("shows a clear empty result without resolution controls", async () => {
    mocks.remediation.mockResolvedValue({
      status: "ready",
      view: {
        outcome: "loaded",
        invitationId: id,
        lockVersion: 8,
        entries: [],
      },
    });
    renderWithIntl(
      <ClientMailboxRemediation companyId={id} roleId={id} invitationId={id} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.remediation.review }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.remediation.load }),
    );
    await waitFor(() =>
      expect(within(dialog).getByText(copy.remediation.empty)).toBeVisible(),
    );
    expect(
      within(dialog).queryByRole("button", { name: copy.remediation.resolve }),
    ).not.toBeInTheDocument();
  });

  it("reveals the observed account only after a deliberate authorized read and requires explicit attestation", async () => {
    const data = inventory();
    if (data.status !== "ready") throw new Error("fixture");
    mocks.remediation.mockResolvedValue({
      status: "ready",
      view: {
        outcome: "loaded",
        invitationId: id,
        lockVersion: 8,
        entries: [
          {
            sessionId: other,
            observedEmail: "unexpected@example.test",
            canResolve: true,
            reason: "wrong_address",
            createdAt: "2026-11-20T00:00:00Z",
            resolvedAt: null,
          },
        ],
      },
    });
    renderWithIntl(
      <ClientMailboxInventory
        data={{
          ...data,
          view: {
            ...data.view,
            invitations: [
              {
                id,
                email: "jamie@example.test",
                status: "revoked",
                expiresAt: "2026-11-22T00:00:00Z",
                lockVersion: 8,
                remediationRequired: true,
              },
            ],
          },
        }}
      />,
    );
    expect(mocks.remediation).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: copy.remediation.review }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).queryByText("unexpected@example.test"),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.remediation.load }),
    );
    await waitFor(() =>
      expect(within(dialog).getByText("unexpected@example.test")).toBeVisible(),
    );
    expect(mocks.remediation.mock.calls[0]?.[1].get("invitationId")).toBe(id);
    const confirm = within(dialog).getByRole("button", {
      name: copy.remediation.resolve,
    });
    expect(confirm).toBeDisabled();
    expect(mocks.mutate).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("radio", { name: copy.remediation.removed }),
    );
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledOnce());
    const form = mocks.mutate.mock.calls[0]?.[1];
    expect(form.get("action")).toBe("resolve_remediation");
    expect(form.get("resourceId")).toBe(other);
    expect(form.get("expectedLockVersion")).toBe("8");
    expect(form.get("remediationResolution")).toBe("account_removed");
  });
  it("blocks consent retry while an account review is required", () => {
    const data = invitation("failed");
    if (data.status !== "ready") throw new Error("fixture");
    renderWithIntl(
      <PublicMailboxConnection
        data={{ ...data, view: { ...data.view, remediationRequired: true } }}
        token={"c".repeat(43)}
        kind="connect"
      />,
    );
    expect(screen.getByText(publicCopy.remediationTitle)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: publicCopy.connectAgain }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: publicCopy.connect }),
    ).not.toBeInTheDocument();
    expect(mocks.request).not.toHaveBeenCalled();
  });
});
describe("public email connection", () => {
  it("describes a Company invitation without inventing a destination role", () => {
    const data = invitation();
    if (data.status !== "ready") throw new Error("fixture");
    renderWithIntl(
      <PublicMailboxConnection
        token={"x".repeat(43)}
        kind="connect"
        data={{ ...data, view: { ...data.view, roleTitle: null } }}
      />,
    );
    expect(
      screen.getByText(
        publicCopy.invitedForCompany.replace("{company}", "Example Company"),
      ),
    ).toBeVisible();
    expect(screen.queryByText("Example Role")).not.toBeInTheDocument();
  });

  it("states consent scope and sends nothing until an explicit start", async () => {
    renderWithIntl(
      <PublicMailboxConnection
        data={invitation()}
        token={"c".repeat(43)}
        kind="connect"
      />,
    );
    expect(screen.getByText(publicCopy.privacyDescription)).toBeVisible();
    expect(screen.getByText(publicCopy.unibox)).toBeVisible();
    expect(screen.getByText(publicCopy.noSending)).toBeVisible();
    expect(mocks.request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: publicCopy.connect }));
    await waitFor(() =>
      expect(screen.getByText(publicCopy.pendingTitle)).toBeVisible(),
    );
    expect(mocks.request.mock.calls[0]?.[1].get("token")).toBe("c".repeat(43));
  });
  it("admin help cannot initiate consent, even when input includes an authorization URL", () => {
    const data = invitation("connecting");
    if (data.status !== "ready") throw new Error("fixture");
    renderWithIntl(
      <PublicMailboxConnection
        data={{
          ...data,
          view: {
            ...data.view,
            authorizationUrl: "https://accounts.google.com/o/oauth2/auth",
          },
        }}
        token={"a".repeat(43)}
        kind="admin"
      />,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      publicCopy.adminTitle,
    );
    expect(
      screen.queryByRole("button", { name: publicCopy.connect }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: publicCopy.connect }),
    ).not.toBeInTheDocument();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("keeps the consent page available while Google opens in a separate tab without a referrer", () => {
    const data = invitation("connecting");
    if (data.status !== "ready") throw new Error("fixture");
    renderWithIntl(
      <PublicMailboxConnection
        data={{
          ...data,
          view: {
            ...data.view,
            authorizationUrl: "https://accounts.google.com/o/oauth2/auth",
          },
        }}
        token={"c".repeat(43)}
        kind="connect"
      />,
    );
    const link = screen.getByRole("link", { name: publicCopy.connect });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(
      screen.getByRole("button", { name: publicCopy.check }),
    ).toBeVisible();
  });
  it("keeps one Google action when an authorization URL arrives before the status refresh", () => {
    const data = invitation();
    if (data.status !== "ready") throw new Error("fixture");
    renderWithIntl(
      <PublicMailboxConnection
        data={{
          ...data,
          view: {
            ...data.view,
            authorizationUrl: "https://accounts.google.com/o/oauth2/auth",
          },
        }}
        token={"c".repeat(43)}
        kind="connect"
      />,
    );
    expect(
      screen.getByRole("link", { name: publicCopy.connect }),
    ).toHaveAccessibleDescription(publicCopy.googleHandoff);
    expect(
      screen.queryByRole("button", { name: publicCopy.connect }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: publicCopy.check }),
    ).toBeVisible();
    expect(screen.getByText(publicCopy.privacyDescription)).toBeVisible();
    expect(screen.getByText(publicCopy.unibox)).toBeVisible();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it.each(["connected", "failed", "uncertain", "expired", "revoked"] as const)(
    "renders settled %s without automatically requesting consent",
    (status) => {
      renderWithIntl(
        <PublicMailboxConnection
          data={invitation(status)}
          token={"c".repeat(43)}
          kind="connect"
        />,
      );
      expect(
        screen.queryByRole("button", { name: publicCopy.connect }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(
          status === "connected"
            ? publicCopy.completeTitle
            : status === "failed" ||
                status === "uncertain" ||
                status === "expired"
              ? publicCopy.failedTitle
              : publicCopy.unavailableTitle,
        ),
      ).toBeVisible();
    },
  );
  it.each(["failed", "uncertain", "expired"] as const)(
    "requests fresh consent from %s only after an explicit retry",
    async (status) => {
      renderWithIntl(
        <PublicMailboxConnection
          data={invitation(status)}
          token={"c".repeat(43)}
          kind="connect"
        />,
      );
      expect(mocks.request).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByRole("button", { name: publicCopy.connectAgain }),
      );
      await waitFor(() => expect(mocks.request).toHaveBeenCalledOnce());
      expect(mocks.request.mock.calls[0]?.[1].get("token")).toBe(
        "c".repeat(43),
      );
    },
  );
  it("shows retryable transport failure", async () => {
    mocks.request.mockResolvedValue({ status: "unavailable" });
    renderWithIntl(
      <PublicMailboxConnection
        data={invitation()}
        token={"c".repeat(43)}
        kind="connect"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: publicCopy.connect }));
    await waitFor(() =>
      expect(screen.getByText(publicCopy.requestFailed)).toBeVisible(),
    );
  });
});
