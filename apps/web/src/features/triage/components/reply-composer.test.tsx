import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type {
  TriageThreadMessage,
  TriageThreadView,
  TriageEmailThreadView,
} from "@provena/application";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  discardReplyDraftAction: vi.fn(),
  loadReplyDraftStateAction: vi.fn(),
  requestReplyDraftAction: vi.fn(),
  sendTriageReplyAction: vi.fn(),
}));
vi.mock("@/features/triage/triage-reply-actions", () => actions);

import { renderWithIntl } from "@/test/render-with-intl";

import type {
  LoadReplyDraftStateActionState,
  ReplyDraftView,
  RequestReplyDraftActionState,
} from "../triage-action-state";
import {
  toTriageThreadView,
  type TriageActionDisabledReason,
} from "../view-model";
import { ReplyComposer, replyDraftPollIntervalMs } from "./reply-composer";

const conversationId = "c0000000-0000-4000-8000-000000000003";
const uuidPattern = /^[0-9a-f-]{36}$/u;
const replyId = "e0000000-0000-4000-8000-000000000001";
const olderReplyId = "e0000000-0000-4000-8000-000000000002";
const draftA = Object.freeze({
  draftId: "d0000000-0000-4000-8000-00000000000a",
  sourceReplyMessageId: replyId,
  text: "Thanks Dana. Tuesday at 10 works; I will send an invite.",
});
const draftB = Object.freeze({
  draftId: "d0000000-0000-4000-8000-00000000000b",
  sourceReplyMessageId: replyId,
  text: "Great to hear, Dana. Does Tuesday morning suit you?",
});

function message(
  overrides: Partial<TriageThreadMessage> = {},
): TriageThreadMessage {
  return {
    addressDiffers: false,
    body: "Hi Dana, I'm building out the founding team.",
    contentAvailable: true,
    direction: "outbound",
    isReply: false,
    messageId: crypto.randomUUID(),
    occurredAt: "2026-09-02T09:00:00.000Z",
    recipientAddress: "dana@example.test",
    senderAddress: "sarah@example.test",
    senderDisplayName: "Sarah Chen",
    senderKind: "mailbox",
    stepCount: 3,
    stepPosition: 1,
    subject: "Founding sales",
    ...overrides,
  };
}

function inbound(body: string): TriageThreadMessage {
  return message({
    body,
    direction: "inbound",
    isReply: true,
    recipientAddress: "sarah@example.test",
    senderAddress: "dana@example.test",
    senderDisplayName: "Dana Fox",
    senderKind: "candidate",
    stepCount: null,
    stepPosition: null,
  });
}

const firstReply = inbound("Sounds good. Could we talk on Tuesday?");

function thread(messages = [message(), firstReply]): TriageEmailThreadView {
  return {
    acknowledgement: { handoffState: null, outcome: null, refused: false },
    actionRow: {
      latestReplySend: null,
      introSendEligible: false,
      mailboxUsable: true,
      providerConnected: true,
      recipientSuppressed: false,
      recipientUnverified: false,
      replyComposer: {
        answerableReplyMessageId: replyId,
        sender: {
          address: "sarah@warpcareers.example",
          firstName: "Sarah",
          lastName: "Chen",
          title: "Head of Talent",
        },
        subject: "Re: Founding sales at Warp",
      },
      replySendBlockedBySiblingThread: false,
      submissionInFlight: false,
    },
    availability: {
      closingDetails: true,
      replySend: true,
      submission: true,
      unmatchedLinking: true,
    },
    candidacyId: "c0000000-0000-4000-8000-000000000001",
    roleSchedulingUrl: null,
    introSentAt: null,
    candidate: {
      currentCompanyName: "Plaid",
      currentTitle: "SDR II",
      name: "Dana Fox",
      suppressed: false,
    },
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
    label: {
      current: "interested",
      latestMemberLabelEventId: null,
      setAt: null,
      setByMemberDisplayName: null,
      source: "member",
    },
    latestReplyMessageId: firstReply.messageId,
    messages,
    operatorTasks: {
      acknowledgementRefusedOpen: false,
      handoffBudgetExhaustedOpen: false,
      intakeFailedOpen: false,
      stopUnconfirmedOpen: null,
      threadIdentityConflictOpen: false,
      unattributedInboundOpen: false,
    },
    personId: "c0000000-0000-4000-8000-000000000005",
    // A matched thread has none: only an unmatched thread resolves a receiving
    // address, so the header must read the mailbox the composer sends from.
    channel: "email",
    receivingMailboxAddress: null,
    roleId: "c0000000-0000-4000-8000-000000000006",
    roleTitle: "Sr SDR",
    sequence: { heldRoles: [], stoppedAt: null },
    status: "open",
    subject: "Founding sales at Warp",
    triageLockVersion: 4,
    triageState: "open",
  };
}

type DraftState =
  | Readonly<{ draft: ReplyDraftView["draft"]; kind: "idle" }>
  | Readonly<{ draft: ReplyDraftView["draft"]; kind: "drafting" }>
  | Readonly<{
      draft: ReplyDraftView["draft"];
      kind: "failed";
      reason: Extract<ReplyDraftView, { kind: "failed" }>["reason"];
    }>;

/** A job on this thread's answerable reply unless `jobReply` says otherwise. */
function loaded(
  draft: DraftState,
  jobReply: string | null = replyId,
): LoadReplyDraftStateActionState {
  return {
    draft: { ...draft, jobSourceReplyMessageId: jobReply },
    status: "loaded",
  };
}

const onClose = vi.fn();
const onRefresh = vi.fn();

function renderComposer({
  introTemplate = null,
  keptText = null,
  sendOff = null,
  view = thread(),
}: {
  introTemplate?: string | null;
  keptText?: string | null;
  sendOff?: TriageActionDisabledReason | null;
  view?: TriageThreadView;
} = {}) {
  const element = (current: TriageThreadView) => (
    <ReplyComposer
      introTemplate={introTemplate}
      keptText={keptText}
      model={toTriageThreadView(current, "2026-09-17T10:00:00.000Z", {
        replySendEnabled: true,
      })}
      onClose={onClose}
      onRefresh={onRefresh}
      sendOff={sendOff}
    />
  );
  const rendered = renderWithIntl(element(view));
  const composer = screen.getByRole("group", { name: "Reply to Dana Fox" });
  return {
    composer,
    rerender: (next: TriageThreadView) => rendered.rerender(element(next)),
  };
}

/**
 * Opens on nothing, asks for a first draft and receives `draft` on the next
 * poll: only a draft this composer asked for is offered.
 */
async function openWithDraft(draft: typeof draftA) {
  actions.loadReplyDraftStateAction.mockResolvedValueOnce(
    loaded({ draft: null, kind: "idle" }),
  );
  actions.requestReplyDraftAction.mockResolvedValue({ status: "drafting" });
  const rendered = renderComposer();
  await waitFor(() =>
    expect(actions.requestReplyDraftAction).toHaveBeenCalledOnce(),
  );
  actions.loadReplyDraftStateAction.mockResolvedValue(
    loaded({ draft, kind: "idle" }),
  );
  await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs));
  await waitFor(() => expect(body(rendered.composer)).toHaveValue(draft.text));
  actions.requestReplyDraftAction.mockClear();
  return rendered;
}

function body(composer: HTMLElement) {
  return within(composer).getByRole("textbox", { name: "Your reply" });
}

function sendButton(composer: HTMLElement) {
  return within(composer).getByRole("button", { name: "Send reply" });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("drafting a reply (TS43, flows R2–R4)", () => {
  it("asks for a first draft, waits with Send off, then fills an editable draft", async () => {
    actions.loadReplyDraftStateAction.mockResolvedValueOnce(
      loaded({ draft: null, kind: "idle" }),
    );
    actions.requestReplyDraftAction.mockResolvedValue({ status: "drafting" });
    const { composer } = renderComposer();

    expect(composer).toHaveTextContent(
      "Reply as Sarah Chen · sarah@warpcareers.example Sender cannot be changed",
    );
    expect(composer).toHaveTextContent("Re: Founding sales at Warp");
    expect(composer).toHaveTextContent(
      "Signs off as Sarah Chen, Head of Talent @ Warp.",
    );
    expect(body(composer)).toHaveFocus();

    await waitFor(() =>
      expect(actions.requestReplyDraftAction).toHaveBeenCalledWith({
        complaint: null,
        conversationId,
        idempotencyKey: expect.stringMatching(uuidPattern),
        previousDraftId: null,
      }),
    );
    expect(body(composer)).toHaveAttribute("readonly");
    expect(body(composer)).toHaveAttribute("placeholder", "Drafting a reply…");
    expect(sendButton(composer)).toBeDisabled();
    expect(sendButton(composer)).toHaveAccessibleDescription(
      "This does not restart the sequence. Suppression is checked again before this goes out.",
    );

    actions.loadReplyDraftStateAction.mockResolvedValue(
      loaded({ draft: draftA, kind: "idle" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs));
    await waitFor(() => expect(body(composer)).toHaveValue(draftA.text));
    expect(within(composer).getByText("Assistant draft")).toBeVisible();
    expect(sendButton(composer)).toBeEnabled();

    fireEvent.change(body(composer), {
      target: { value: `${draftA.text} Speak soon.` },
    });
    expect(within(composer).queryByText("Assistant draft")).toBeNull();

    const reads = actions.loadReplyDraftStateAction.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs * 3));
    expect(actions.loadReplyDraftStateAction).toHaveBeenCalledTimes(reads);
  });

  it("prefills a draft that answers this reply without asking for another", async () => {
    actions.loadReplyDraftStateAction.mockResolvedValue(
      loaded({ draft: draftA, kind: "idle" }),
    );
    const { composer } = renderComposer();
    await waitFor(() => expect(body(composer)).toHaveValue(draftA.text));
    expect(within(composer).getByText("Assistant draft")).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs * 2));
    expect(actions.requestReplyDraftAction).not.toHaveBeenCalled();
  });

  it("never offers a draft or failure for another reply, and asks for one", async () => {
    const stale = { ...draftA, sourceReplyMessageId: olderReplyId };
    actions.loadReplyDraftStateAction.mockResolvedValueOnce(
      loaded(
        { draft: stale, kind: "failed", reason: "timed_out" },
        olderReplyId,
      ),
    );
    actions.requestReplyDraftAction.mockResolvedValue({ status: "drafting" });
    const { composer } = renderComposer();
    await waitFor(() =>
      expect(actions.requestReplyDraftAction).toHaveBeenCalledWith(
        expect.objectContaining({ complaint: null, previousDraftId: null }),
      ),
    );
    expect(body(composer)).toHaveValue("");
    expect(within(composer).queryByText("Assistant draft")).toBeNull();
    expect(within(composer).queryByRole("alert")).toBeNull();

    // The job is live; the older draft is still the newest, and not offered.
    actions.loadReplyDraftStateAction.mockResolvedValueOnce(
      loaded({ draft: stale, kind: "drafting" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs));
    expect(body(composer)).toHaveValue("");
    actions.loadReplyDraftStateAction.mockResolvedValue(
      loaded({ draft: draftB, kind: "idle" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs));
    await waitFor(() => expect(body(composer)).toHaveValue(draftB.text));
    expect(actions.requestReplyDraftAction).toHaveBeenCalledOnce();
  });

  it("waits out a live job for another reply before asking for its own", async () => {
    actions.loadReplyDraftStateAction.mockResolvedValueOnce(
      loaded({ draft: null, kind: "drafting" }, olderReplyId),
    );
    actions.requestReplyDraftAction.mockResolvedValue({ status: "drafting" });
    const { composer } = renderComposer();
    await waitFor(() =>
      expect(actions.loadReplyDraftStateAction).toHaveBeenCalledOnce(),
    );
    expect(actions.requestReplyDraftAction).not.toHaveBeenCalled();
    expect(body(composer)).toHaveAttribute("readonly");

    actions.loadReplyDraftStateAction.mockResolvedValueOnce(
      loaded(
        {
          draft: { ...draftB, sourceReplyMessageId: olderReplyId },
          kind: "idle",
        },
        olderReplyId,
      ),
    );
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs));
    await waitFor(() =>
      expect(actions.requestReplyDraftAction).toHaveBeenCalledOnce(),
    );
    expect(body(composer)).toHaveValue("");
  });

  it("keeps Write it myself editable when a pending draft request settles", async () => {
    let answer: (state: RequestReplyDraftActionState) => void = () => undefined;
    actions.loadReplyDraftStateAction.mockResolvedValueOnce(
      loaded({ draft: null, kind: "idle" }),
    );
    actions.requestReplyDraftAction.mockReturnValue(
      new Promise<RequestReplyDraftActionState>((resolve) => {
        answer = resolve;
      }),
    );
    const { composer } = renderComposer();
    await waitFor(() =>
      expect(actions.requestReplyDraftAction).toHaveBeenCalledOnce(),
    );
    fireEvent.click(
      within(composer).getByRole("button", { name: "Write it myself" }),
    );
    await act(async () => answer({ status: "drafting" }));
    expect(body(composer)).not.toHaveAttribute("readonly");
    expect(body(composer)).toHaveValue("");
    expect(body(composer)).toHaveFocus();

    fireEvent.change(body(composer), { target: { value: "Tuesday works." } });
    actions.loadReplyDraftStateAction.mockResolvedValue(
      loaded({ draft: draftA, kind: "idle" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs * 2));
    expect(body(composer)).toHaveValue("Tuesday works.");
    expect(sendButton(composer)).toBeEnabled();
    expect(actions.loadReplyDraftStateAction).toHaveBeenCalledOnce();
  });

  it("does not request a draft when a pending read settles after Write it myself", async () => {
    let answer: (state: LoadReplyDraftStateActionState) => void = () =>
      undefined;
    actions.loadReplyDraftStateAction.mockReturnValue(
      new Promise<LoadReplyDraftStateActionState>((resolve) => {
        answer = resolve;
      }),
    );
    const { composer } = renderComposer();
    await waitFor(() =>
      expect(actions.loadReplyDraftStateAction).toHaveBeenCalledOnce(),
    );
    fireEvent.click(
      within(composer).getByRole("button", { name: "Write it myself" }),
    );
    await act(async () => answer(loaded({ draft: null, kind: "idle" })));
    expect(actions.requestReplyDraftAction).not.toHaveBeenCalled();
    expect(body(composer)).not.toHaveAttribute("readonly");
    expect(body(composer)).toHaveValue("");
  });

  it("names a failed draft and keeps the composer usable by hand", async () => {
    actions.loadReplyDraftStateAction.mockResolvedValueOnce(
      loaded({ draft: null, kind: "idle" }),
    );
    actions.requestReplyDraftAction.mockResolvedValue({ status: "drafting" });
    actions.loadReplyDraftStateAction.mockResolvedValue(
      loaded({ draft: null, kind: "failed", reason: "grounding_refused" }),
    );
    const { composer } = renderComposer();
    await waitFor(() =>
      expect(actions.requestReplyDraftAction).toHaveBeenCalledOnce(),
    );
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs));
    expect(
      await within(composer).findByText(
        "Could not draft the reply: the draft said something a reply may not say. Write it yourself or try again.",
      ),
    ).toBeVisible();
    fireEvent.click(
      within(composer).getByRole("button", { name: "Write it myself" }),
    );
    expect(body(composer)).not.toHaveAttribute("readonly");
    expect(body(composer)).toHaveValue("");
    expect(within(composer).queryByRole("alert")).toBeNull();
  });

  it("names a draft that could not finish without repeating itself", async () => {
    actions.loadReplyDraftStateAction.mockResolvedValue(
      loaded({ draft: null, kind: "idle" }),
    );
    actions.requestReplyDraftAction.mockResolvedValue({
      reason: "could_not_finish",
      status: "failed",
    });
    const { composer } = renderComposer();
    expect(
      await within(composer).findByText(
        "Could not draft the reply. Write it yourself or try again.",
      ),
    ).toBeVisible();
  });

  it("says the assistant is not configured while the reply prompt is off", async () => {
    actions.loadReplyDraftStateAction.mockResolvedValue(
      loaded({ draft: null, kind: "idle" }),
    );
    actions.requestReplyDraftAction.mockResolvedValue({
      reason: "not_configured",
      status: "failed",
    });
    const { composer } = renderComposer();
    expect(
      await within(composer).findByText(
        "Could not draft the reply: the assistant is not configured. Write it yourself or try again.",
      ),
    ).toBeVisible();
  });
});

describe("regenerating (flows R5–R6)", () => {
  it("records what was wrong with the reply chips and replaces an unedited draft", async () => {
    const { composer } = await openWithDraft(draftA);

    fireEvent.click(
      within(composer).getByRole("button", { name: "Regenerate" }),
    );
    const complaints = within(composer).getByRole("group", {
      name: "What was wrong",
    });
    expect(within(complaints).getAllByRole("checkbox")).toHaveLength(5);
    for (const label of [
      "Inaccurate",
      "Wrong tone",
      "Too long",
      "Does not answer their question",
      "Wrong emphasis",
    ]) {
      expect(
        within(complaints).getByRole("checkbox", { name: label }),
      ).toBeVisible();
    }
    fireEvent.click(
      within(complaints).getByRole("checkbox", { name: "Wrong tone" }),
    );
    fireEvent.click(
      within(composer).getByRole("button", { name: "Regenerate" }),
    );
    await waitFor(() =>
      expect(actions.requestReplyDraftAction).toHaveBeenCalledWith({
        complaint: { chips: ["wrong_tone"], text: "", wanted: "" },
        conversationId,
        idempotencyKey: expect.stringMatching(uuidPattern),
        previousDraftId: draftA.draftId,
      }),
    );

    actions.loadReplyDraftStateAction.mockResolvedValue(
      loaded({ draft: draftB, kind: "idle" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs));
    await waitFor(() => expect(body(composer)).toHaveValue(draftB.text));
  });

  it("keeps the composer and the text when the draft to regenerate was retired", async () => {
    const { composer } = await openWithDraft(draftA);
    actions.requestReplyDraftAction.mockResolvedValue({
      code: "not_found",
      status: "error",
    });
    fireEvent.change(body(composer), { target: { value: "Mine now." } });
    fireEvent.click(
      within(composer).getByRole("button", { name: "Regenerate" }),
    );
    fireEvent.click(
      within(composer).getByRole("checkbox", { name: "Wrong tone" }),
    );
    fireEvent.click(
      within(composer).getByRole("button", { name: "Regenerate" }),
    );
    expect(
      await within(composer).findByText(
        "That draft was already replaced. Your text is kept; send it or write it yourself.",
      ),
    ).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(body(composer)).toHaveValue("Mine now.");
  });

  it("never replaces hand-edited text", async () => {
    actions.sendTriageReplyAction.mockResolvedValue({ status: "queued" });
    const { composer } = await openWithDraft(draftA);
    const edited = `${draftA.text} Bring your questions.`;
    fireEvent.change(body(composer), { target: { value: edited } });

    fireEvent.click(
      within(composer).getByRole("button", { name: "Regenerate" }),
    );
    fireEvent.change(
      within(composer).getByRole("textbox", { name: "Anything else" }),
      { target: { value: "Too stiff" } },
    );
    fireEvent.click(
      within(composer).getByRole("button", { name: "Regenerate" }),
    );
    await waitFor(() =>
      expect(actions.requestReplyDraftAction).toHaveBeenCalledOnce(),
    );
    const reads = actions.loadReplyDraftStateAction.mock.calls.length;
    actions.loadReplyDraftStateAction.mockResolvedValue(
      loaded({ draft: draftB, kind: "idle" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs));
    await waitFor(() =>
      expect(actions.loadReplyDraftStateAction).toHaveBeenCalledTimes(
        reads + 1,
      ),
    );
    expect(body(composer)).toHaveValue(edited);

    fireEvent.click(sendButton(composer));
    await waitFor(() =>
      expect(actions.sendTriageReplyAction).toHaveBeenCalledWith(
        expect.objectContaining({ bodyText: edited, draftId: null }),
      ),
    );
  });
});

describe("sending (TS34, TS57, TS58, flows R7, R9–R10)", () => {
  it("opens an editable intro without requesting an AI draft and sends exact intro intent", async () => {
    const template =
      "Hi Dana, good news — Warp would like to meet you. Looking forward to it, Sarah";
    actions.sendTriageReplyAction.mockResolvedValue({ status: "queued" });
    const { composer } = renderComposer({ introTemplate: template });
    expect(body(composer)).toHaveValue(template);
    expect(within(composer).getByText("Intro from the template")).toBeVisible();
    expect(within(composer).getByText("Edit freely")).toBeVisible();
    expect(
      within(composer).queryByText(/Signs off as/),
    ).not.toBeInTheDocument();
    expect(
      within(composer).queryByRole("button", { name: "Discard" }),
    ).toBeNull();
    expect(actions.loadReplyDraftStateAction).not.toHaveBeenCalled();
    expect(actions.requestReplyDraftAction).not.toHaveBeenCalled();
    fireEvent.change(body(composer), { target: { value: `${template}.` } });
    fireEvent.click(sendButton(composer));
    await waitFor(() =>
      expect(actions.sendTriageReplyAction).toHaveBeenCalledWith(
        expect.objectContaining({
          bodyText: `${template}.`,
          draftId: null,
          intro: true,
        }),
      ),
    );
  });

  it("queues the reply with its draft and version, then collapses", async () => {
    let answer: (value: unknown) => void = () => undefined;
    actions.sendTriageReplyAction.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { composer } = await openWithDraft(draftA);

    fireEvent.click(sendButton(composer));
    const pending = within(composer).getByRole("button", { name: "Sending…" });
    expect(pending).toBeDisabled();
    expect(pending).toHaveAttribute("aria-busy", "true");
    expect(
      within(composer).getByRole("button", { name: "Discard" }),
    ).toBeDisabled();
    expect(actions.sendTriageReplyAction).toHaveBeenCalledWith({
      bodyText: draftA.text,
      conversationId,
      draftId: draftA.draftId,
      expectedLockVersion: 4,
      idempotencyKey: expect.stringMatching(uuidPattern),
      intro: false,
    });

    await act(async () => answer({ status: "queued" }));
    expect(onClose).toHaveBeenCalledWith("queued");
  });

  it("opens an archived Role's reply for the Member to write, and drafts nothing", async () => {
    const { composer } = renderComposer({
      // Both thread reads turn Submit off for an inactive Role or Company.
      view: {
        ...thread(),
        availability: { ...thread().availability, submission: false },
      },
    });
    expect(body(composer)).toHaveValue("");
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs * 2));
    expect(actions.loadReplyDraftStateAction).not.toHaveBeenCalled();
    expect(actions.requestReplyDraftAction).not.toHaveBeenCalled();
    expect(
      within(composer).queryByRole("button", { name: "Write it myself" }),
    ).toBeNull();
    fireEvent.change(body(composer), {
      target: { value: "Thanks for coming back. The role has been filled." },
    });
    expect(sendButton(composer)).toBeEnabled();
  });

  it("reopens holding a refused send's text without drafting over it (TS58)", async () => {
    renderComposer({ keptText: "Tuesday works for me." });
    const composer = screen.getByRole("group", { name: "Reply to Dana Fox" });
    expect(body(composer)).toHaveValue("Tuesday works for me.");
    await act(() => vi.advanceTimersByTimeAsync(replyDraftPollIntervalMs * 2));
    expect(actions.loadReplyDraftStateAction).not.toHaveBeenCalled();
    expect(actions.requestReplyDraftAction).not.toHaveBeenCalled();
    expect(sendButton(composer)).toBeEnabled();
  });

  it("keeps the text and names the reason when the send is refused", async () => {
    actions.sendTriageReplyAction.mockResolvedValue({
      reason: "person_suppressed",
      status: "blocked",
    });
    const { composer } = renderComposer({ keptText: "Tuesday works." });
    fireEvent.click(sendButton(composer));
    expect(
      await within(composer).findByText(
        "Reply is off: this person is suppressed at Warp.",
      ),
    ).toBeVisible();
    expect(body(composer)).toHaveValue("Tuesday works.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("draws Send off with the reply's reason line while the read says so", () => {
    const { composer } = renderComposer({
      keptText: "Tuesday works.",
      sendOff: { companyName: "Warp", kind: "person_suppressed" },
    });
    expect(sendButton(composer)).toBeDisabled();
    expect(sendButton(composer)).toHaveAccessibleDescription(
      "This does not restart the sequence. Suppression is checked again before this goes out. Reply is off: this person is suppressed at Warp.",
    );
  });

  it.each([
    ["<b>Tuesday</b>", "Write the reply as plain text, without HTML."],
    [
      "Hi {first_name}, Tuesday works.",
      "Remove the placeholder in curly braces: nothing fills it in a reply.",
    ],
    ["x".repeat(4_001), "Keep the reply to 4,000 characters or fewer."],
  ])("refuses %s before sending", async (text, sentence) => {
    const { composer } = renderComposer({ keptText: "" });
    fireEvent.change(body(composer), { target: { value: text } });
    expect(within(composer).getByText(sentence)).toBeVisible();
    expect(body(composer)).toHaveAttribute("aria-invalid", "true");
    expect(sendButton(composer)).toBeDisabled();
    fireEvent.click(sendButton(composer));
    expect(actions.sendTriageReplyAction).not.toHaveBeenCalled();
  });

  it("R10: says the candidate wrote again, keeps the text and sends on the new version", async () => {
    actions.sendTriageReplyAction.mockResolvedValueOnce({ status: "changed" });
    const { composer, rerender } = renderComposer({
      keptText: "Tuesday works.",
    });
    fireEvent.click(sendButton(composer));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce());
    expect(
      within(composer).getByText(
        "This thread changed while you were typing. Read it, then send again.",
      ),
    ).toBeVisible();

    const again = inbound("Actually, Wednesday is better.");
    const refreshed = thread([message(), firstReply, again]);
    rerender({ ...refreshed, triageLockVersion: 5 });
    expect(
      within(composer).getByText(
        "Dana wrote again while you were typing. Read it before sending.",
      ),
    ).toBeVisible();
    expect(
      within(composer).queryByText(
        "This thread changed while you were typing. Read it, then send again.",
      ),
    ).toBeNull();
    expect(body(composer)).toHaveValue("Tuesday works.");
    expect(sendButton(composer)).toBeEnabled();

    actions.sendTriageReplyAction.mockResolvedValueOnce({ status: "queued" });
    fireEvent.click(sendButton(composer));
    await waitFor(() =>
      expect(actions.sendTriageReplyAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ expectedLockVersion: 5 }),
      ),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledWith("queued"));
  });

  it("sends an edit once more without its draft when a regeneration retired it", async () => {
    const { composer } = await openWithDraft(draftA);
    const edited = `${draftA.text} Bring your questions.`;
    fireEvent.change(body(composer), { target: { value: edited } });
    fireEvent.click(
      within(composer).getByRole("button", { name: "Regenerate" }),
    );
    fireEvent.click(
      within(composer).getByRole("checkbox", { name: "Too long" }),
    );
    fireEvent.click(
      within(composer).getByRole("button", { name: "Regenerate" }),
    );
    await waitFor(() =>
      expect(actions.requestReplyDraftAction).toHaveBeenCalledOnce(),
    );

    // The regeneration finished on the server and discarded draft A before
    // the composer's poll saw it.
    actions.sendTriageReplyAction
      .mockResolvedValueOnce({ code: "not_found", status: "error" })
      .mockResolvedValueOnce({ status: "queued" });
    fireEvent.click(sendButton(composer));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith("queued"));
    const [first, second] = actions.sendTriageReplyAction.mock.calls.map(
      ([input]) => input,
    );
    expect(first).toMatchObject({ bodyText: edited, draftId: draftA.draftId });
    expect(second).toMatchObject({ bodyText: edited, draftId: null });
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it("says the reply was not sent when the send is refused outright", async () => {
    actions.sendTriageReplyAction.mockResolvedValue({
      code: "unavailable",
      status: "error",
    });
    const { composer } = renderComposer({ keptText: "Tuesday works." });
    fireEvent.click(sendButton(composer));
    expect(
      await within(composer).findByText(
        "Your reply was not sent. Your text is kept; try again.",
      ),
    ).toBeVisible();
    expect(body(composer)).toHaveValue("Tuesday works.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("names an empty body against the body, not as a highlighted field", async () => {
    actions.sendTriageReplyAction.mockResolvedValue({
      code: "body_empty",
      status: "error",
    });
    const { composer } = renderComposer({ keptText: "Tuesday works." });
    fireEvent.click(sendButton(composer));
    const problem = await within(composer).findByText(
      "The reply is empty. Write something before sending.",
    );
    expect(problem).toBeVisible();
    expect(
      within(composer).queryByText(
        "Check the highlighted field and try again.",
      ),
    ).toBeNull();
    fireEvent.change(body(composer), { target: { value: "Wednesday works." } });
    expect(
      within(composer).queryByText(
        "The reply is empty. Write something before sending.",
      ),
    ).toBeNull();
  });

  it("keeps the text when the thread is not found", async () => {
    actions.sendTriageReplyAction.mockResolvedValue({
      code: "not_found",
      status: "error",
    });
    const { composer } = renderComposer({ keptText: "Tuesday works." });
    fireEvent.click(sendButton(composer));
    expect(
      await within(composer).findByText(
        "That thread is no longer available. Nothing was changed.",
      ),
    ).toBeVisible();
    expect(actions.sendTriageReplyAction).toHaveBeenCalledOnce();
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    expect(body(composer)).toHaveValue("Tuesday works.");
  });

  it("discards without sending", () => {
    const { composer } = renderComposer({ keptText: "Tuesday works." });
    fireEvent.click(within(composer).getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledWith("discarded");
    expect(actions.sendTriageReplyAction).not.toHaveBeenCalled();
    // A kept text has no draft to discard.
    expect(actions.discardReplyDraftAction).not.toHaveBeenCalled();
  });

  it("marks the draft it held discarded", async () => {
    actions.discardReplyDraftAction.mockResolvedValue({ status: "discarded" });
    const { composer } = await openWithDraft(draftA);
    fireEvent.change(body(composer), { target: { value: "Edited." } });
    fireEvent.click(within(composer).getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledWith("discarded");
    expect(actions.discardReplyDraftAction).toHaveBeenCalledWith({
      draftId: draftA.draftId,
      idempotencyKey: expect.stringMatching(uuidPattern),
    });
  });
});
