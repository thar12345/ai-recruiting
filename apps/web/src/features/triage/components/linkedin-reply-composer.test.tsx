import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type {
  LinkedInTriageReplySend,
  TriageThreadMessage,
  TriageThreadView,
} from "@provena/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  sendLinkedInTriageReplyAction: vi.fn(),
}));
vi.mock("@/features/triage/triage-linkedin-reply-actions", () => actions);

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  toLinkedInReplyPanel,
  type LinkedInReplyBlockReason,
  type LinkedInReplyPanel,
} from "../linkedin-reply-view-model";
import {
  toTriageThreadView,
  type TriageActionDisabledReason,
} from "../view-model";
import { LinkedInReplyComposer } from "./linkedin-reply-composer";
import { MessageHistory } from "./message-history";

const copy = englishMessages.Product.Triage.linkedinReply;
const conversationId = "c0000000-0000-4000-8000-000000000003";
const latestMessageId = "e0000000-0000-4000-8000-000000000001";

function message(
  overrides: Partial<TriageThreadMessage> = {},
): TriageThreadMessage {
  return {
    addressDiffers: false,
    body: "Happy to chat about the role.",
    contentAvailable: true,
    direction: "inbound",
    isReply: true,
    messageId: latestMessageId,
    occurredAt: "2026-11-22T09:00:00.000Z",
    recipientAddress: null,
    senderAddress: null,
    senderDisplayName: "Dana Fox",
    senderKind: "candidate",
    stepCount: null,
    stepPosition: null,
    subject: null,
    ...overrides,
  };
}

function thread(messages = [message()]): TriageThreadView {
  return {
    acknowledgement: { handoffState: null, outcome: null, refused: false },
    actionRow: null,
    availability: {
      closingDetails: true,
      replySend: false,
      submission: false,
      unmatchedLinking: false,
    },
    candidacyId: "c0000000-0000-4000-8000-000000000001",
    candidate: {
      currentCompanyName: "Plaid",
      currentTitle: "SDR II",
      name: "Dana Fox",
      suppressed: false,
    },
    channel: "linkedin",
    classification: {
      attemptNumber: 1,
      errorCode: null,
      jobLive: false,
      predictedLabel: "interested",
      rationale: null,
      state: "labelled",
    },
    closing: {
      chips: null,
      closeOutcome: null,
      closeReasonSource: null,
      closeReasonSummary: null,
      handledAt: null,
      handledByDisplayName: null,
      reopenedAt: null,
      reopenedFromOutcome: null,
      submissionId: null,
      submissionNote: null,
      text: null,
    },
    companyId: "c0000000-0000-4000-8000-000000000002",
    companyName: "Warp",
    companySlug: "warp",
    conversationId,
    declineAntiPatterns: [],
    edgeTag: null,
    facts: {
      classificationJobLive: false,
      classificationState: "labelled",
      closeOutcome: null,
      currentLabel: "interested",
      currentLabelSource: "member",
      edgeTag: null,
      handledAt: null,
      latestInboundContentAvailable: true,
      latestReplyFromDifferentAddress: false,
      providerStopPending: false,
      reopenedAt: null,
      status: "open",
      triageState: "open",
    },
    introSentAt: null,
    label: {
      current: "interested",
      latestMemberLabelEventId: null,
      setAt: null,
      setByMemberDisplayName: null,
      source: "member",
    },
    latestReplyMessageId: latestMessageId,
    messages,
    operatorTasks: {
      acknowledgementRefusedOpen: false,
      handoffBudgetExhaustedOpen: false,
      intakeFailedOpen: false,
      stopUnconfirmedOpen: null,
      threadIdentityConflictOpen: false,
      unattributedInboundOpen: false,
    },
    ownerActive: true,
    submissionInFlight: false,
    personId: "c0000000-0000-4000-8000-000000000005",
    receivingMailboxAddress: null,
    roleId: "c0000000-0000-4000-8000-000000000006",
    roleSchedulingUrl: null,
    roleTitle: "Sr SDR",
    sequence: { heldRoles: [], stoppedAt: null },
    status: "open",
    subject: null,
    triageLockVersion: 4,
    triageState: "open",
  } as TriageThreadView;
}

function readyPanel(
  block: LinkedInReplyBlockReason | null = null,
): Extract<LinkedInReplyPanel, { status: "ready" }> {
  return {
    block,
    latestMessageId,
    lockVersion: 7,
    originalSenderDisplayName: "Hana Manager",
    sends: [],
    status: "ready",
  };
}

const onClose = vi.fn();
const onRefresh = vi.fn();

function renderComposer(
  sendOff: TriageActionDisabledReason | null = null,
  panel = readyPanel(),
) {
  const model = toTriageThreadView(thread(), "2026-11-23T10:00:00.000Z", {
    linkedInReply: panel,
  });
  return renderWithIntl(
    <LinkedInReplyComposer
      model={model}
      onClose={onClose}
      onRefresh={onRefresh}
      panel={panel}
      sendOff={sendOff}
    />,
  );
}

function body(): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name: copy.bodyLabel });
}

function sendButton(): HTMLElement {
  return screen.getByRole("button", { name: copy.send });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("LinkedInReplyComposer", () => {
  it("is a named section with a heading, a labelled plain textarea and focus in it", () => {
    renderComposer();
    const region = screen.getByRole("region", { name: copy.heading });
    expect(
      within(region).getByRole("heading", { level: 3, name: copy.heading }),
    ).toBeInTheDocument();
    expect(body()).toHaveFocus();
    expect(
      within(region).getByText(
        copy.replyAs.replace("{sender}", "Hana Manager"),
      ),
    ).toBeInTheDocument();
  });

  it("offers no subject, signature, intro or assistant draft", () => {
    renderComposer();
    const region = screen.getByRole("region", { name: copy.heading });
    expect(within(region).getAllByRole("textbox")).toHaveLength(1);
    expect(
      within(region).queryByRole("button", { name: /draft|regenerate/iu }),
    ).toBeNull();
    expect(within(region).queryByText(/subject:/iu)).toBeNull();
    expect(region).toHaveTextContent(copy.plainText);
  });

  it("counts normalised characters against 4,000 and describes the field with it", () => {
    renderComposer();
    expect(screen.getByText("0 of 4,000 characters")).toBeInTheDocument();
    fireEvent.change(body(), { target: { value: "  Hello\r\n  " } });
    const counter = screen.getByText("5 of 4,000 characters");
    expect(body().getAttribute("aria-describedby")).toContain(counter.id);
  });

  it("refuses more than 4,000 characters inline without calling the server", () => {
    renderComposer();
    fireEvent.change(body(), { target: { value: "x".repeat(4_001) } });
    expect(body()).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByText("Shorten the message to 4,000 characters or fewer."),
    ).toBeInTheDocument();
    fireEvent.click(sendButton());
    expect(actions.sendLinkedInTriageReplyAction).not.toHaveBeenCalled();
  });

  it("refuses an empty message only once Send is pressed", () => {
    renderComposer();
    expect(screen.queryByText(copy.bodyEmpty)).toBeNull();
    fireEvent.click(sendButton());
    expect(screen.getByText(copy.bodyEmpty)).toBeInTheDocument();
    expect(actions.sendLinkedInTriageReplyAction).not.toHaveBeenCalled();
  });

  it("sends the read's version and latest message, then closes without saying it was sent", async () => {
    let settle: (state: { status: "queued" }) => void = () => undefined;
    actions.sendLinkedInTriageReplyAction.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    renderComposer();
    fireEvent.change(body(), { target: { value: "Tuesday works." } });
    fireEvent.click(sendButton());
    expect(
      await screen.findByRole("button", { name: copy.pending }),
    ).toHaveAttribute("aria-busy", "true");
    // A second press while the first is in flight sends nothing more.
    fireEvent.click(screen.getByRole("button", { name: copy.pending }));
    expect(onClose).not.toHaveBeenCalled();
    settle({ status: "queued" });
    await waitFor(() => expect(onClose).toHaveBeenCalledWith("queued"));
    expect(actions.sendLinkedInTriageReplyAction).toHaveBeenCalledOnce();
    expect(actions.sendLinkedInTriageReplyAction).toHaveBeenCalledWith({
      bodyText: "Tuesday works.",
      conversationId,
      expectedLatestMessageId: latestMessageId,
      expectedLockVersion: 7,
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
    });
    expect(screen.queryByText(copy.bubble.sent)).toBeNull();
    expect(screen.queryByText(copy.bubble.delivered)).toBeNull();
  });

  it("reuses the key when retrying unchanged text after unavailable, and rotates it for new text", async () => {
    actions.sendLinkedInTriageReplyAction.mockResolvedValue({
      code: "unavailable",
      status: "error",
    });
    renderComposer();
    fireEvent.change(body(), { target: { value: "Tuesday works." } });
    fireEvent.click(sendButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      copy.errors.unavailable,
    );
    fireEvent.click(sendButton());
    await waitFor(() =>
      expect(actions.sendLinkedInTriageReplyAction).toHaveBeenCalledTimes(2),
    );
    fireEvent.change(body(), { target: { value: "Wednesday works." } });
    fireEvent.click(sendButton());
    await waitFor(() =>
      expect(actions.sendLinkedInTriageReplyAction).toHaveBeenCalledTimes(3),
    );
    const keys = actions.sendLinkedInTriageReplyAction.mock.calls.map(
      ([input]) => (input as { idempotencyKey: string }).idempotencyKey,
    );
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[1]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("never says the reply did not go when the action throws: it may have been queued", async () => {
    actions.sendLinkedInTriageReplyAction.mockRejectedValue(new Error("lost"));
    renderComposer();
    fireEvent.change(body(), { target: { value: "Tuesday works." } });
    fireEvent.click(sendButton());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(copy.errors.unavailable);
    expect(alert).not.toHaveTextContent(/nothing went/iu);
    expect(body()).toHaveValue("Tuesday works.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps the text and refreshes when the thread changed underneath", async () => {
    actions.sendLinkedInTriageReplyAction.mockResolvedValue({
      status: "changed",
    });
    renderComposer();
    fireEvent.change(body(), { target: { value: "Tuesday works." } });
    fireEvent.click(sendButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.changed);
    expect(body()).toHaveValue("Tuesday works.");
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    [
      "original_sender_unavailable",
      copy.blocked.original_sender_unavailable.replace(
        "{sender}",
        "Hana Manager",
      ),
    ],
    [
      "sender_incident_open",
      copy.blocked.sender_incident_open.replace("{sender}", "Hana Manager"),
    ],
    [
      "person_suppressed",
      copy.blocked.person_suppressed.replace("{company}", "Warp"),
    ],
    ["inbound_unreviewed", copy.blocked.inbound_unreviewed],
    ["thread_contested", copy.blocked.thread_contested],
    ["thread_binding_unproven", copy.blocked.thread_binding_unproven],
    ["history_unavailable", copy.blocked.history_unavailable],
    ["authority_unavailable", copy.blocked.authority_unavailable],
    ["reply_disabled", copy.blocked.reply_disabled],
    ["send_in_flight", copy.blocked.send_in_flight],
  ] as const)(
    "says the specific %s line when the command refuses",
    async (reason, line) => {
      actions.sendLinkedInTriageReplyAction.mockResolvedValue({
        reason,
        status: "blocked",
      });
      renderComposer();
      fireEvent.change(body(), { target: { value: "Tuesday works." } });
      fireEvent.click(sendButton());
      expect(await screen.findByRole("alert")).toHaveTextContent(line);
      expect(body()).toHaveValue("Tuesday works.");
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it("turns Send off with the read's reason and describes it", () => {
    renderComposer({
      candidateName: "Dana Fox",
      companyName: "Warp",
      kind: "linkedin_reply_blocked",
      reason: "send_outcome_unknown",
      senderName: "Hana Manager",
    });
    expect(sendButton()).toBeDisabled();
    const reason = screen.getByText(copy.blocked.send_outcome_unknown);
    expect(sendButton().getAttribute("aria-describedby")).toBe(
      reason.closest("p")?.id,
    );
  });

  it("closes on Cancel without a refresh", () => {
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: copy.cancel }));
    expect(onClose).toHaveBeenCalledWith("cancelled");
  });
});

describe("LinkedIn reply bubbles in the history", () => {
  function sendRow(
    overrides: Partial<LinkedInTriageReplySend>,
  ): LinkedInTriageReplySend {
    return {
      acceptedAt: null,
      authorMemberId: "22222222-2222-4222-8222-222222222222",
      authorName: "Ana Member",
      bodyText: "Tuesday works.",
      completedAt: null,
      confirmedAt: null,
      createdAt: "2026-11-23T09:00:00.000Z",
      failureCode: null,
      possibleDispatchAt: null,
      refusalCode: null,
      sendId: crypto.randomUUID(),
      sentMessageId: null,
      state: "queued",
      unknownCode: null,
      ...overrides,
    };
  }

  function renderHistory(
    sends: readonly LinkedInTriageReplySend[],
    messages = [message()],
  ) {
    const panel = toLinkedInReplyPanel(
      {
        composer: { available: true, refusalCode: null },
        latestMessageId,
        lockVersion: 1,
        originalSenderName: "Hana Manager",
        sends,
      },
      true,
    );
    return renderWithIntl(
      <MessageHistory
        linkedInSends={panel.status === "ready" ? panel.sends : []}
        thread={thread(messages)}
      />,
    );
  }

  it.each([
    ["queued", copy.bubble.sending],
    ["dispatching", copy.bubble.sending],
    ["unknown", copy.bubble.maybe_sent],
    ["unresolved", copy.bubble.maybe_sent],
  ] as const)("draws a %s send in words", (state, text) => {
    renderHistory([sendRow({ state })]);
    const bubble = screen.getByRole("article", {
      name: copy.bubble.label.replace("{status}", text),
    });
    expect(bubble).toHaveTextContent("Tuesday works.");
    expect(bubble).toHaveTextContent(text);
  });

  it("names why a send did not go", () => {
    renderHistory([
      sendRow({
        refusalCode: "thread_changed" as LinkedInTriageReplySend["refusalCode"],
        state: "refused",
      }),
      sendRow({ refusalCode: "sender_incident_open", state: "refused" }),
      sendRow({ failureCode: "provider_rate_limited", state: "failed" }),
    ]);
    expect(
      screen.getByText(
        copy.bubble.not_sent.replace(
          "{reason}",
          copy.notSent.sender_incident_open,
        ),
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        copy.bubble.not_sent.replace("{reason}", copy.notSent.rate_limited),
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        copy.bubble.not_sent.replace("{reason}", copy.notSent.thread_changed),
      ),
    ).toBeInTheDocument();
  });

  it("marks the thread message an accepted or confirmed send became, once", () => {
    const accepted = message({
      body: "Tuesday works.",
      direction: "outbound",
      isReply: false,
      messageId: "e0000000-0000-4000-8000-0000000000aa",
      occurredAt: "2026-11-23T09:01:00.000Z",
      senderDisplayName: "Ana Member",
      senderKind: "member",
    });
    const confirmed = message({
      body: "See you then.",
      direction: "outbound",
      isReply: false,
      messageId: "e0000000-0000-4000-8000-0000000000bb",
      occurredAt: "2026-11-23T09:05:00.000Z",
      senderDisplayName: "Ana Member",
      senderKind: "member",
    });
    renderHistory(
      [
        sendRow({ sentMessageId: accepted.messageId, state: "accepted" }),
        sendRow({
          bodyText: "See you then.",
          sentMessageId: confirmed.messageId,
          state: "confirmed",
        }),
      ],
      [message(), accepted, confirmed],
    );
    expect(screen.getAllByText("Tuesday works.")).toHaveLength(1);
    expect(screen.getByText(copy.bubble.sent)).toBeInTheDocument();
    expect(screen.getByText(copy.bubble.delivered)).toBeInTheDocument();
    expect(screen.queryByText(copy.bubble.sending)).toBeNull();
  });

  it("draws no bubble on an email thread's history", () => {
    renderWithIntl(<MessageHistory thread={thread()} />);
    expect(
      screen.queryByRole("article", { name: /LinkedIn reply/u }),
    ).toBeNull();
  });
});
