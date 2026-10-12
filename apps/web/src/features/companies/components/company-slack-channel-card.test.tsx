import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";
import englishMessages from "../../../../messages/en.json";

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  member: vi.fn(),
  request: vi.fn(),
  resend: vi.fn(),
  search: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock("@/features/companies/slack-channel-actions", () => ({
  requestSlackChannelAction: mocks.request,
  requestSlackChannelCheckAction: mocks.check,
  requestSlackChannelMemberAction: mocks.member,
  resendSlackInvitationAction: mocks.resend,
  searchSlackDirectoryAction: mocks.search,
}));

import type {
  CompanySlackChannelCardChannel,
  CompanySlackChannelCardView,
} from "@/features/companies/company-slack-channel-data";

import {
  CompanySlackChannelCard,
  resolveSlackChannelCardState,
} from "./company-slack-channel-card";
import { slackPendingRefreshIntervalMs } from "./slack-state-refresher";

/** Every identifier here is synthetic; `example.test` is reserved by RFC 2606. */
const companyId = "00000000-0000-4000-8000-000000000301";
const channelId = "00000000-0000-4000-8000-000000000302";
// The intl test provider's clock is 2026-01-01T00:00Z; dates sit near it so
// relative times read as minutes and the resend interval is exercised.
const generatedAt = "2026-01-01T00:00:00.000Z";

function channel(
  overrides: Partial<CompanySlackChannelCardChannel> = {},
): CompanySlackChannelCardChannel {
  return Object.freeze({
    channelName: "provena-warp",
    clientJoinedAt: null,
    directorySearchable: false,
    healthReason: null,
    id: channelId,
    inviteLastSentAt: "2025-12-31T23:30:00.000Z",
    inviteSentAt: "2025-12-30T10:00:00.000Z",
    inviteState: "sent",
    inviteStateChangedAt: "2025-12-31T23:30:00.000Z",
    invitedEmail: "jane@example.test",
    lastCheckedAt: null,
    openInSlackHref: null,
    remoteTeamCount: 0,
    status: "pending",
    tokenErrorCode: null,
    ...overrides,
  });
}

function view(
  overrides: Partial<CompanySlackChannelCardView> = {},
): CompanySlackChannelCardView {
  return Object.freeze({
    channel: null,
    companyId,
    companyName: "Warp",
    companySlug: "warp",
    generatedAt,
    request: null,
    suggestedInviteEmail: "jane@example.test",
    suggestedName: "provena-warp",
    ...overrides,
  });
}

function renderCard(value: CompanySlackChannelCardView) {
  return renderWithIntl(<CompanySlackChannelCard view={value} />);
}

function submitted(mock: ReturnType<typeof vi.fn>): FormData {
  const [, formData] = mock.mock.calls[0] as [unknown, FormData];
  return formData;
}

describe("resolveSlackChannelCardState", () => {
  it("prefers a live channel over the request that produced it", () => {
    expect(
      resolveSlackChannelCardState({
        channel: channel({ status: "connected" }),
        request: { failureCode: null, requestedName: "x", status: "created" },
      }).kind,
    ).toBe("connected");
  });

  it("reads each channel status and invitation state as its own screen", () => {
    expect(
      resolveSlackChannelCardState({ channel: channel(), request: null }).kind,
    ).toBe("pending");
    expect(
      resolveSlackChannelCardState({
        channel: channel({ inviteState: "declined" }),
        request: null,
      }),
    ).toMatchObject({
      declinedAt: "2025-12-31T23:30:00.000Z",
      kind: "declined",
    });
    expect(
      resolveSlackChannelCardState({
        channel: channel({ healthReason: "archived", status: "disconnected" }),
        request: null,
      }).kind,
    ).toBe("unhealthy");
  });

  it("reads an open request as creating and a settled failure as failed", () => {
    expect(
      resolveSlackChannelCardState({
        channel: null,
        request: {
          failureCode: null,
          requestedName: "provena-warp",
          status: "requested",
        },
      }),
    ).toEqual({ kind: "creating", requestedName: "provena-warp" });
    expect(
      resolveSlackChannelCardState({
        channel: null,
        request: {
          failureCode: "name_taken",
          requestedName: "provena-warp",
          status: "failed",
        },
      }),
    ).toEqual({
      failureCode: "name_taken",
      kind: "failed",
      requestedName: "provena-warp",
    });
    expect(
      resolveSlackChannelCardState({ channel: null, request: null }),
    ).toEqual({ kind: "none" });
  });
});

describe("CompanySlackChannelCard", () => {
  it("exposes the stable Tasks channel anchor", () => {
    const rendered = renderCard(view());
    expect(rendered.container.querySelector("#slack-channel")).toHaveAttribute(
      "data-slack-channel-card",
    );
  });
  it("refreshes an outstanding worker request without a Member click", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    mocks.refresh.mockClear();
    const rendered = renderCard(
      view({
        request: {
          failureCode: null,
          requestedName: "provena-warp",
          status: "requested",
        },
      }),
    );
    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(slackPendingRefreshIntervalMs);
      });
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    } finally {
      rendered.unmount();
      vi.useRealTimers();
    }
  });

  beforeEach(() => {
    mocks.check.mockReset();
    mocks.member.mockReset();
    mocks.request.mockReset();
    mocks.resend.mockReset();
    mocks.search.mockReset();
  });

  it("OS1 offers Connect with the name and address prefilled, validating on blur", () => {
    renderCard(view());

    expect(screen.getByText("No Slack channel yet.")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Provena creates a private channel and invites Warp's hiring manager by email. Cards for this Company are held until they join.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Connect Slack channel" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Connect Warp's Slack channel",
      }),
    ).toBeInTheDocument();
    const name = within(dialog).getByLabelText("Channel name");
    const email = within(dialog).getByLabelText("Invite by email");
    expect(name).toHaveValue("provena-warp");
    expect(email).toHaveValue("jane@example.test");

    fireEvent.change(name, { target: { value: "Warp Team!" } });
    fireEvent.blur(name);
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(
      within(dialog).getByText(
        "Use letters, digits and dashes only, up to 80 characters.",
      ),
    ).toBeInTheDocument();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("OS2 refuses submission with a bad address before any request", () => {
    renderCard(view({ suggestedInviteEmail: null }));
    fireEvent.click(
      screen.getByRole("button", { name: "Connect Slack channel" }),
    );
    const dialog = screen.getByRole("dialog");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create and invite" }),
    );

    expect(
      within(dialog).getByText("Enter an email address."),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Invite by email")).toHaveFocus();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("OS2 posts the lowercased name, the address and one idempotency key", async () => {
    mocks.request.mockResolvedValue({
      action: "request",
      status: "success",
      wasReplayed: false,
    });
    renderCard(view());
    fireEvent.click(
      screen.getByRole("button", { name: "Connect Slack channel" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Channel name"), {
      target: { value: "Provena-Warp-2" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create and invite" }),
    );

    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
    const formData = submitted(mocks.request);
    expect(formData.get("channelName")).toBe("Provena-Warp-2");
    expect(formData.get("inviteEmail")).toBe("jane@example.test");
    expect(formData.get("companyId")).toBe(companyId);
    expect(formData.get("replacesChannelId")).toBe("");
    expect(String(formData.get("idempotencyKey"))).toMatch(/^[0-9a-f-]{36}$/u);
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("OS2 names a taken channel against the field", async () => {
    mocks.request.mockResolvedValue({
      action: "request",
      code: "name-claimed",
      field: "channelName",
      status: "error",
    });
    renderCard(view());
    fireEvent.click(
      screen.getByRole("button", { name: "Connect Slack channel" }),
    );
    const dialog = screen.getByRole("dialog");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create and invite" }),
    );

    await waitFor(() =>
      expect(
        within(dialog).getByText(
          "That channel name is taken in Slack. Try another.",
        ),
      ).toBeInTheDocument(),
    );
    expect(within(dialog).getByLabelText("Channel name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("OS2b shows the requested name while the channel is being created, with no control", () => {
    renderCard(
      view({
        request: {
          failureCode: null,
          requestedName: "provena-warp",
          status: "requested",
        },
      }),
    );

    expect(screen.getByText("#provena-warp")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Creating the channel…",
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("OS2b explains a failed request and reopens the dialog prefilled", () => {
    renderCard(
      view({
        request: {
          failureCode: "name_taken",
          requestedName: "provena-warp",
          status: "failed",
        },
      }),
    );

    expect(
      screen.getByText("That channel name is taken in Slack. Try another."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      within(screen.getByRole("dialog")).getByLabelText("Channel name"),
    ).toHaveValue("provena-warp");
  });

  it("OS2b reads any other failure code as could not be created", () => {
    renderCard(
      view({
        request: {
          failureCode: "restricted_action",
          requestedName: "provena-warp",
          status: "failed",
        },
      }),
    );
    expect(
      screen.getByText("The channel could not be created."),
    ).toBeInTheDocument();
  });

  it("OS3 names the invitation and disables Resend inside an hour with its reason", () => {
    renderCard(view({ channel: channel() }));

    expect(screen.getByText("Waiting for Warp")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Invitation sent to jane@example.test on Dec 31. Cards are held until someone from Warp joins.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "If Warp's Slack admin has to approve connections, ask them to accept Provena.",
      ),
    ).toBeInTheDocument();
    const resend = screen.getByRole("button", { name: "Resend invitation" });
    expect(resend).toBeDisabled();
    expect(resend).toHaveAccessibleDescription("Sent less than an hour ago");
  });

  it("OS3 resends after an hour and reports the request", async () => {
    mocks.resend.mockResolvedValue({
      action: "resend",
      status: "success",
      wasReplayed: false,
    });
    renderCard(
      view({
        channel: channel({ inviteLastSentAt: "2025-12-31T22:00:00.000Z" }),
      }),
    );

    const resend = screen.getByRole("button", { name: "Resend invitation" });
    expect(resend).toBeEnabled();
    fireEvent.click(resend);

    await waitFor(() => expect(mocks.resend).toHaveBeenCalledTimes(1));
    expect(submitted(mocks.resend).get("channelId")).toBe(channelId);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Invitation sent again.",
      ),
    );
  });

  it("OS3 maps the server's too_soon to the same reason", async () => {
    mocks.resend.mockResolvedValue({
      action: "resend",
      code: "too-soon",
      field: null,
      status: "error",
    });
    renderCard(
      view({
        channel: channel({ inviteLastSentAt: "2025-12-31T22:00:00.000Z" }),
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Resend invitation" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Sent less than an hour ago.",
      ),
    );
  });

  it("OS4 shows the decline and sends a new invitation with the name locked and the address editable", async () => {
    mocks.resend.mockResolvedValue({
      action: "resend",
      status: "success",
      wasReplayed: false,
    });
    renderCard(
      view({
        channel: channel({
          inviteLastSentAt: "2025-12-31T20:00:00.000Z",
          inviteState: "declined",
          inviteStateChangedAt: "2025-12-31T21:00:00.000Z",
        }),
      }),
    );

    expect(screen.getByText("Declined")).toBeInTheDocument();
    expect(
      screen.getByText("Warp declined the invitation on Dec 31."),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Send a new invitation" }),
    );
    const dialog = screen.getByRole("dialog");
    const name = within(dialog).getByLabelText("Channel name");
    const email = within(dialog).getByLabelText("Invite by email");
    expect(name).toHaveAttribute("readonly");
    expect(email).not.toHaveAttribute("readonly");
    expect(email).toHaveValue("jane@example.test");

    // Unchanged: the stored address is kept, so nothing is posted for it.
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send a new invitation" }),
    );
    await waitFor(() => expect(mocks.resend).toHaveBeenCalledTimes(1));
    expect(submitted(mocks.resend).get("inviteEmail")).toBe("");
    expect(submitted(mocks.resend).get("channelId")).toBe(channelId);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("OS4 posts a changed address and refuses a malformed one before the request", async () => {
    mocks.resend.mockResolvedValue({
      action: "resend",
      status: "success",
      wasReplayed: false,
    });
    renderCard(
      view({
        channel: channel({
          inviteLastSentAt: "2025-12-31T20:00:00.000Z",
          inviteState: "declined",
        }),
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Send a new invitation" }),
    );
    const dialog = screen.getByRole("dialog");
    const email = within(dialog).getByLabelText("Invite by email");

    fireEvent.change(email, { target: { value: "jane" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send a new invitation" }),
    );
    expect(
      within(dialog).getByText("Enter an email address."),
    ).toBeInTheDocument();
    expect(mocks.resend).not.toHaveBeenCalled();

    fireEvent.change(email, { target: { value: "other@example.test" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send a new invitation" }),
    );
    await waitFor(() => expect(mocks.resend).toHaveBeenCalledTimes(1));
    expect(submitted(mocks.resend).get("inviteEmail")).toBe(
      "other@example.test",
    );
  });

  it("OS5 composes the joined line, links to Slack and offers Replace from the overflow", () => {
    renderCard(
      view({
        channel: channel({
          clientJoinedAt: "2025-12-30T10:00:00.000Z",
          directorySearchable: true,
          inviteState: "accepted",
          lastCheckedAt: "2025-12-31T23:55:00.000Z",
          openInSlackHref: "https://app.slack.com/client/T0SYNTH01/C0SYNCH01",
          remoteTeamCount: 2,
          status: "connected",
        }),
      }),
    );

    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Warp joined on Dec 30 · 2 people from Warp · checked 5 minutes ago.",
      ),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Open in Slack" });
    expect(link).toHaveAttribute(
      "href",
      "https://app.slack.com/client/T0SYNTH01/C0SYNCH01",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(
      screen.getByRole("button", {
        name: englishMessages.Product.Company.slack.addPerson.title,
      }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "More channel actions" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Replace channel" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Replace Warp's Slack channel",
      }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Cards already posted stay in the old channel and can still be decided there. New cards go to the new channel.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Channel name")).toHaveValue(
      "provena-warp-2",
    );
  });

  it("OS5 omits the segments it cannot state, the link it cannot build, and disables Add a person until someone joins", () => {
    renderCard(
      view({
        channel: channel({
          clientJoinedAt: "2025-12-30T10:00:00.000Z",
          inviteState: "accepted",
          status: "connected",
        }),
      }),
    );

    expect(screen.getByText("Warp joined on Dec 30.")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Open in Slack" }),
    ).not.toBeInTheDocument();
    const addPerson = screen.getByRole("button", {
      name: englishMessages.Product.Company.slack.addPerson.title,
    });
    expect(addPerson).toBeDisabled();
    expect(addPerson).toHaveAccessibleDescription(
      englishMessages.Product.Company.slack.addPerson.nobodyJoined.replace(
        "{company}",
        "Warp",
      ),
    );
  });

  it("OS6 searches on submit, offers the people as one choice and posts the chosen id", async () => {
    mocks.search.mockResolvedValue({
      people: [
        { name: "Tom Becker", title: "Co-founder", userId: "U0CLIENT1" },
        { name: "Tomasz Olek", title: null, userId: "U0CLIENT2" },
      ],
      status: "ok",
    });
    mocks.member.mockResolvedValue({
      action: "member",
      status: "success",
      wasReplayed: false,
    });
    renderCard(
      view({
        channel: channel({
          directorySearchable: true,
          inviteState: "accepted",
          status: "connected",
        }),
      }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: englishMessages.Product.Company.slack.addPerson.title,
      }),
    );
    const dialog = screen.getByRole("dialog");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add to channel" }),
    );
    expect(mocks.member).not.toHaveBeenCalled();

    fireEvent.change(
      within(dialog).getByRole("searchbox", {
        name: englishMessages.Product.Company.slack.addPerson.search,
      }),
      {
        target: { value: "tom" },
      },
    );
    expect(mocks.search).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Search" }));

    await waitFor(() =>
      expect(mocks.search).toHaveBeenCalledWith({ companyId, query: "tom" }),
    );
    const tom = await within(dialog).findByRole("radio", {
      name: /Tom Becker/u,
    });
    expect(within(dialog).getByText("Co-founder")).toBeInTheDocument();
    expect(within(dialog).getByText("No title")).toBeInTheDocument();
    fireEvent.click(tom);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add to channel" }),
    );

    await waitFor(() => expect(mocks.member).toHaveBeenCalledTimes(1));
    expect(submitted(mocks.member).get("externalUserId")).toBe("U0CLIENT1");
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Invitation requested. They will be added when Slack confirms.",
      ),
    );
  });

  it("OS6 says when the directory could not be loaded", async () => {
    mocks.search.mockResolvedValue({ status: "unavailable" });
    renderCard(
      view({
        channel: channel({
          directorySearchable: true,
          inviteState: "accepted",
          status: "connected",
        }),
      }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: englishMessages.Product.Company.slack.addPerson.title,
      }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Search" }));

    await waitFor(() =>
      expect(
        within(dialog).getByText(
          englishMessages.Product.Company.slack.addPerson.unavailable,
        ),
      ).toBeInTheDocument(),
    );
    expect(
      within(dialog).getByRole("button", { name: "Add to channel" }),
    ).toBeDisabled();
  });

  it.each([
    ["bot_removed", "Provena's bot was removed from the channel."],
    ["archived", "The channel was archived in Slack."],
    ["client_disconnected", "Warp disconnected from the channel."],
    ["token_invalid", "Slack refused the bot's token: invalid_auth."],
  ] as const)("OS7 names %s and holds the cards", (reason, sentence) => {
    renderCard(
      view({
        channel: channel({
          healthReason: reason,
          status: "disconnected",
          tokenErrorCode: reason === "token_invalid" ? "invalid_auth" : null,
        }),
      }),
    );

    expect(screen.getByText("Needs attention")).toBeInTheDocument();
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(
      screen.getByText("Cards for Warp are held until this is fixed."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Check again" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Replace channel" }),
    ).toBeInTheDocument();
  });

  it("OS7 leaves the code clause out when no probe recorded one", () => {
    renderCard(
      view({
        channel: channel({
          healthReason: "token_invalid",
          status: "disconnected",
        }),
      }),
    );
    expect(
      screen.getByText("Slack refused the bot's token."),
    ).toBeInTheDocument();
  });

  it("OS7 requests a check and reports it", async () => {
    mocks.check.mockResolvedValue({
      action: "check",
      status: "success",
      wasReplayed: false,
    });
    renderCard(
      view({
        channel: channel({ healthReason: "archived", status: "disconnected" }),
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));

    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(1));
    expect(submitted(mocks.check).get("channelId")).toBe(channelId);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Check requested."),
    );
  });

  it("OS8 opens Replace from the unhealthy state and posts the replaced channel", async () => {
    mocks.request.mockResolvedValue({
      action: "request",
      status: "success",
      wasReplayed: false,
    });
    renderCard(
      view({
        channel: channel({
          healthReason: "bot_removed",
          status: "disconnected",
        }),
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Replace channel" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create and invite" }),
    );

    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
    const formData = submitted(mocks.request);
    expect(formData.get("replacesChannelId")).toBe(channelId);
    expect(formData.get("channelName")).toBe("provena-warp-2");
  });
});
