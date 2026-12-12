import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import messages from "../../../../messages/en.json";
import type {
  SubmissionClientState,
  SubmissionDeliveryView,
  TriageThreadMessage,
  TriageThreadView,
  TriageEmailThreadView,
  TriageLinkedInThreadView,
  TriageThreadActionRow,
} from "@provena/application";
import type { TriageThreadFacts } from "@provena/domain";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The pane calls the Server Actions module, which is `server-only`, and polls
// through the page's refresher; both are replaced so this file is about what
// the pane draws and what it sends.
const actions = vi.hoisted(() => ({
  annotateReplyLabelEventAction: vi.fn(),
  classifyAgainAction: vi.fn(),
  loadMoreTriageInboxAction: vi.fn(),
  openTriageThreadAction: vi.fn(),
  refreshTriageThreadAction: vi.fn(),
  relabelTriageThreadAction: vi.fn(),
  tagTriageThreadAction: vi.fn(),
}));
vi.mock("@/features/triage/triage-actions", () => actions);
const decisionActions = vi.hoisted(() => ({
  closeTriageThreadNotInterestedAction: vi.fn(),
  declineTriageThreadAction: vi.fn(),
}));
vi.mock("@/features/triage/triage-decision-actions", () => decisionActions);
const submitActions = vi.hoisted(() => ({
  loadSubmitNoteDraftStateAction: vi.fn(),
  requestSubmitNoteDraftAction: vi.fn(),
  submitFromTriageAction: vi.fn(),
}));
vi.mock("@/features/triage/triage-submit-actions", () => submitActions);
vi.mock("@/features/triage/submission-delivery-actions", () => ({
  withdrawSubmissionAction: vi.fn(),
  retrySubmissionDeliveryAction: vi.fn(),
}));
vi.mock("@/features/triage/submission-correction-actions", () => ({
  recordSubmissionDecisionCorrectionAction: vi.fn(),
}));
const replyActions = vi.hoisted(() => ({
  loadReplyDraftStateAction: vi.fn(),
  requestReplyDraftAction: vi.fn(),
  sendTriageReplyAction: vi.fn(),
}));
vi.mock("@/features/triage/triage-reply-actions", () => replyActions);
const linkedInReplyActions = vi.hoisted(() => ({
  sendLinkedInTriageReplyAction: vi.fn(),
}));
vi.mock(
  "@/features/triage/triage-linkedin-reply-actions",
  () => linkedInReplyActions,
);
const unmatchedActions = vi.hoisted(() => ({
  dismissUnmatchedReplyAction: vi.fn(),
  reviewHistoricalReplyAction: vi.fn(),
  linkUnmatchedReplyAction: vi.fn(),
  searchUnmatchedLinkCandidatesAction: vi.fn(),
}));
vi.mock("@/features/triage/triage-unmatched-actions", () => unmatchedActions);

const refresher = vi.hoisted(() => ({
  autoSelectedThreadId: null as string | null,
  explicitlyOpenedThreadId: null as string | null,
  openExplicitly: vi.fn(),
  paused: false,
  refreshNow: vi.fn(),
  registerThreadPoll: vi.fn(),
  selectAutomatically: vi.fn(),
}));
vi.mock("@/features/triage/components/triage-refresher", () => ({
  useTriageRefresher: () => refresher,
}));

vi.mock("server-only", () => ({}));
import type {
  LinkedInReplyBlockReason,
  LinkedInReplyPanel,
  LinkedInReplySendView,
} from "../linkedin-reply-view-model";
import { toTriageMessageBodies } from "../message-body-data";

import englishMessages from "../../../../messages/en.json";

import { renderWithIntl } from "@/test/render-with-intl";

import type { RefreshTriageThreadActionState } from "../triage-action-state";
import {
  toTriageThreadView,
  type TriageRegionData,
  type TriageThreadViewModel,
} from "../view-model";
import { ThreadPane } from "./thread-pane";

const generatedAt = "2026-09-16T10:00:00.000Z";
const conversationId = "c0000000-0000-4000-8000-000000000003";
const roleId = "c0000000-0000-4000-8000-000000000006";

function facts(overrides: Partial<TriageThreadFacts> = {}): TriageThreadFacts {
  return {
    classificationJobLive: false,
    classificationState: "labelled",
    closeOutcome: null,
    currentLabel: "interested",
    currentLabelSource: "ai",
    edgeTag: null,
    handledAt: null,
    latestInboundContentAvailable: true,
    latestReplyFromDifferentAddress: false,
    providerStopPending: false,
    reopenedAt: null,
    status: "open",
    triageState: "open",
    ...overrides,
  };
}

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

const reply = message({
  body: "Thanks Sarah, this sounds interesting.\n\nOn Tue, Sarah wrote:\n> Hi Dana",
  direction: "inbound",
  isReply: true,
  occurredAt: "2026-09-04T11:02:00.000Z",
  recipientAddress: "sarah@example.test",
  senderAddress: "dana@example.test",
  senderDisplayName: "Dana Fox",
  senderKind: "candidate",
  stepCount: null,
  stepPosition: null,
});

function thread(
  factOverrides: Partial<TriageThreadFacts> = {},
  overrides: Partial<TriageEmailThreadView> = {},
): TriageEmailThreadView {
  const threadFacts = facts(factOverrides);
  return {
    acknowledgement: { handoffState: null, outcome: null, refused: false },
    actionRow: {
      latestReplySend: null,
      introSendEligible: false,
      mailboxUsable: null,
      providerConnected: null,
      recipientSuppressed: null,
      recipientUnverified: null,
      replyComposer: null,
      replySendBlockedBySiblingThread: null,
      submissionInFlight: null,
    },
    availability: {
      closingDetails: false,
      replySend: false,
      submission: false,
      unmatchedLinking: false,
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
      jobLive: threadFacts.classificationJobLive,
      predictedLabel: threadFacts.currentLabel,
      rationale: "asks about comp and availability",
      state: threadFacts.classificationState,
    },
    closing: {
      chips: null,
      closeOutcome: threadFacts.closeOutcome,
      closeReasonSummary: null,
      closeReasonSource: null,
      handledAt: threadFacts.handledAt,
      handledByDisplayName: null,
      reopenedAt: threadFacts.reopenedAt,
      reopenedFromOutcome: null,
      submissionId: null,
      submissionNote: null,
      text: null,
    },
    companyId: "c0000000-0000-4000-8000-000000000002",
    companyName: "Warp",
    companySlug: null,
    conversationId,
    declineAntiPatterns: null,
    edgeTag: null,
    facts: threadFacts,
    label: {
      current: threadFacts.currentLabel,
      latestMemberLabelEventId: null,
      setAt: null,
      setByMemberDisplayName: null,
      source: threadFacts.currentLabelSource,
    },
    latestReplyMessageId: reply.messageId,
    messages: [message(), reply],
    operatorTasks: {
      acknowledgementRefusedOpen: false,
      handoffBudgetExhaustedOpen: false,
      intakeFailedOpen: false,
      stopUnconfirmedOpen: null,
      threadIdentityConflictOpen: false,
      unattributedInboundOpen: false,
    },
    ownerActive: true,
    personId: "c0000000-0000-4000-8000-000000000005",
    channel: "email",
    receivingMailboxAddress: "sarah@example.test",
    roleId,
    roleTitle: "Sr SDR",
    sequence: { heldRoles: [], stoppedAt: "2026-09-04T11:02:00.000Z" },
    status: threadFacts.status,
    subject: "Founding sales at Warp",
    triageLockVersion: 4,
    triageState: threadFacts.triageState,
    ...overrides,
  };
}

function ready(
  view: TriageThreadView,
  at = generatedAt,
): TriageRegionData<TriageThreadViewModel> {
  return {
    status: "ready",
    view: {
      ...toTriageThreadView(view, at),
      historicalReviews: {
        status: "ready",
        triageLockVersion: view.triageLockVersion,
        replies: [],
      },
    },
  };
}

function renderPane(
  data: TriageRegionData<TriageThreadViewModel> | null,
  threadId: string | null = conversationId,
) {
  return renderWithIntl(
    <ThreadPane listHref="/triage" thread={data} threadId={threadId} />,
  );
}

function decisions() {
  return screen.getByRole("group", { name: "Decisions" });
}

beforeEach(() => {
  refresher.autoSelectedThreadId = null;
  refresher.explicitlyOpenedThreadId = null;
  actions.openTriageThreadAction.mockResolvedValue({ status: "already_open" });
  refresher.registerThreadPoll.mockReturnValue(() => undefined);
});

describe("thread pane states (TS49, TS51, TS53, TS54)", () => {
  it("asks for a selection when no thread is named", () => {
    renderPane(null, null);
    expect(screen.getByRole("region", { name: "Thread" })).toHaveTextContent(
      "Select a thread",
    );
  });

  it("marks the thread busy while it loads", () => {
    renderPane(null);
    expect(
      screen.getByRole("status", { name: "Loading the thread" }),
    ).toHaveAttribute("aria-busy", "true");
  });

  it("offers Try again when the thread read failed", () => {
    renderPane({ correlationId: "synthetic", status: "unavailable" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This thread could not be loaded.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresher.refreshNow).toHaveBeenCalledOnce();
  });

  it("leads back to the list when the thread is not available", () => {
    renderPane({ status: "not_found" });
    expect(
      screen.getByText(
        "That thread does not exist, or it is not one you can see.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Back to Triage" }),
    ).toHaveAttribute("href", "/triage");
  });
});

describe("a matched thread (TS12, TS15, TS19, §F)", () => {
  it("names the region after the candidate and draws the header and label", () => {
    renderPane(ready(thread()));
    const region = screen.getByRole("region", { name: "Dana Fox" });
    expect(within(region).getByText("Email")).toBeVisible();
    // The Role is named, never linked: no Role route reads only persisted
    // truth, so a link would show this Role's name over fixture candidates.
    expect(within(region).getByText("Warp, Sr SDR")).toBeVisible();
    expect(
      within(region).queryByRole("link", { name: "Warp, Sr SDR" }),
    ).toBeNull();
    expect(
      within(region)
        .queryAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).not.toContain(`/roles/${roleId}/candidates`);
    expect(region).toHaveTextContent("SDR II at Plaid · Warp, Sr SDR");
    const label = screen.getByRole("combobox", { name: "Label" });
    expect(label).toHaveTextContent("Interested");
    expect(label).toHaveAccessibleDescription("Set by the assistant");
    expect(
      screen.getByText(
        "Labelled Interested by the assistant: asks about comp and availability",
      ),
    ).toBeVisible();
  });

  it("names a nameless thread exactly as its list row does", () => {
    renderPane(ready(thread({}, { candidate: null })));
    expect(
      screen.getByRole("heading", { level: 2, name: "Unknown sender" }),
    ).toBeVisible();
  });

  it("draws the stored thread with its divider and collapsed quoted text", () => {
    renderPane(ready(thread()));
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: /Founding sales at Warp/u,
      }),
    ).toHaveTextContent("2 messages");
    const scroll = screen.getByRole("group", { name: "Message history" });
    // Screens §Keyboard: the history is one stop, and scrolls by keyboard.
    expect(scroll).toHaveAttribute("tabindex", "0");
    expect(scroll).toHaveClass("overflow-y-auto");
    // The header stays above it, outside the scroll.
    expect(
      within(scroll).queryByRole("heading", { level: 2 }),
    ).not.toBeInTheDocument();
    const history = within(scroll).getByRole("list");
    expect(history).toHaveTextContent(
      "Sarah Chen · sarah@example.test · Sep 2 · Step 1 of 3",
    );
    expect(history).toHaveTextContent("to Dana Fox · Step 1 of 3");
    expect(history).toHaveTextContent("Dana Fox · Sep 4, 11:02");
    expect(history).toHaveTextContent("Sequence stopped on reply · Sep 4");
    expect(screen.queryByText(/> Hi Dana/u)).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Show quoted text" }));
    expect(screen.getByText(/> Hi Dana/u)).toBeVisible();
  });

  it("collapses earlier outbound steps to one line that expands in place", () => {
    const steps = [1, 2, 3].map((position) =>
      message({ body: `Step ${position} body`, stepPosition: position }),
    );
    renderPane(ready(thread({}, { messages: [...steps, reply] })));
    const first = screen.getByRole("button", {
      name: /Show the full message from Sarah Chen.*Step 1 body/u,
    });
    expect(first).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getAllByRole("button", { name: /Show the full message/u }),
    ).toHaveLength(2);
    fireEvent.click(first);
    expect(screen.getByText("Step 1 body")).toBeVisible();
  });

  it("shows the body placeholder and the different-address pill (TS17, TS18)", () => {
    const late = {
      ...reply,
      addressDiffers: true,
      body: null,
      contentAvailable: false,
      senderAddress: "dana.home@example.test",
    };
    renderPane(
      ready(
        thread(
          { latestInboundContentAvailable: false },
          { messages: [message(), late] },
        ),
      ),
    );
    expect(
      screen.getByText(
        "Message content not yet available. It usually arrives within a few minutes.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("Dana Fox · dana.home@example.test · Sep 4, 11:02"),
    ).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Label" }),
    ).toHaveAccessibleDescription("Waiting for the message content");
  });

  it("keeps every decision focusable and off with its reason (phase 1)", () => {
    renderPane(ready(thread()));
    const region = decisions();
    // Not a landmark inside the thread's region, and never wider than it.
    expect(region.tagName).toBe("DIV");
    expect(
      within(screen.getByRole("region", { name: "Dana Fox" })).queryAllByRole(
        "region",
      ),
    ).toHaveLength(0);
    expect(region).toHaveClass("min-w-0", "overflow-x-auto");
    for (const name of ["Submit", "Decline", "Reply", "Not interested"]) {
      const button = within(region).getByRole("button", { name });
      expect(button).not.toBeDisabled();
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).toHaveAccessibleDescription("Not available yet.");
    }
    expect(within(region).getAllByText("Not available yet.")).toHaveLength(1);
    expect(region).toHaveTextContent(
      "Labels are guesses. Buttons are decisions.",
    );
  });

  it("names the unknown state and never guesses (TS56)", () => {
    renderPane(ready(thread({ closeOutcome: null, triageState: "handled" })));
    expect(screen.getByText("Status unavailable")).toBeVisible();
    expect(screen.getByText("State code: close_outcome=null")).toBeVisible();
    expect(
      within(decisions()).getByRole("button", { name: "Submit" }),
    ).toHaveAccessibleDescription(
      "Decisions are off until this thread's state is known.",
    );
  });

  it("replaces the row with the outcome on a closed thread (TS35)", () => {
    renderPane(
      ready(
        thread(
          {
            closeOutcome: "declined",
            handledAt: "2026-08-22T09:00:00.000Z",
            triageState: "handled",
          },
          {
            closing: {
              ...thread().closing,
              closeOutcome: "declined",
              handledAt: "2026-08-22T09:00:00.000Z",
              handledByDisplayName: "Hayk",
            },
          },
        ),
      ),
    );
    const region = decisions();
    expect(region).toHaveTextContent("Declined by Hayk · Aug 22");
    expect(within(region).queryByRole("button")).toBeNull();
  });

  it("never draws an empty date when the read has none", () => {
    renderPane(
      ready(
        thread(
          {
            closeOutcome: "declined",
            currentLabelSource: "member",
            triageState: "handled",
          },
          {
            closing: {
              ...thread().closing,
              closeOutcome: "declined",
              handledAt: null,
              handledByDisplayName: "Hayk",
            },
            label: {
              ...thread().label,
              setAt: null,
              setByMemberDisplayName: "Hayk",
              source: "member",
            },
          },
        ),
      ),
    );
    const region = decisions();
    expect(region).toHaveTextContent(/Declined by Hayk$/u);
    expect(document.body).not.toHaveTextContent(/·\s*$|· ·|on \./u);
  });
});

describe("opening and focus", () => {
  it("opens an unread thread once and never on a refresh", async () => {
    const unread = ready(thread({ triageState: "unread" }));
    const { rerender } = renderPane(unread);
    await waitFor(() =>
      expect(actions.openTriageThreadAction).toHaveBeenCalledWith(
        conversationId,
      ),
    );
    rerender(
      <ThreadPane
        listHref="/triage"
        thread={unread}
        threadId={conversationId}
      />,
    );
    expect(actions.openTriageThreadAction).toHaveBeenCalledOnce();
  });

  it("draws TS1's automatic selection without opening it or taking focus", async () => {
    const unread = ready(thread({ triageState: "unread" }));
    const { rerender } = renderPane(null, null);
    refresher.autoSelectedThreadId = conversationId;
    rerender(
      <ThreadPane
        listHref="/triage"
        thread={unread}
        threadId={conversationId}
      />,
    );
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading).not.toHaveFocus();
    await act(async () => Promise.resolve());
    expect(actions.openTriageThreadAction).not.toHaveBeenCalled();

    // The Member presses that thread's row: now it is opened, and focus moves.
    refresher.autoSelectedThreadId = null;
    rerender(
      <ThreadPane
        listHref="/triage"
        thread={unread}
        threadId={conversationId}
      />,
    );
    await waitFor(() =>
      expect(actions.openTriageThreadAction).toHaveBeenCalledWith(
        conversationId,
      ),
    );
    expect(screen.getByRole("heading", { level: 2 })).toHaveFocus();
  });

  it("does not open a thread that is already open", () => {
    renderPane(ready(thread()));
    expect(actions.openTriageThreadAction).not.toHaveBeenCalled();
  });

  it("moves focus to the heading only when the selection changes", () => {
    const first = ready(thread());
    const { rerender } = renderPane(first);
    expect(screen.getByRole("heading", { level: 2 })).not.toHaveFocus();

    const otherId = "c0000000-0000-4000-8000-000000000099";
    const other = ready(
      thread(
        {},
        {
          candidate: { ...thread().candidate!, name: "Marcus Webb" },
          conversationId: otherId,
        },
      ),
    );
    rerender(
      <ThreadPane listHref="/triage" thread={other} threadId={otherId} />,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Marcus Webb" }),
    ).toHaveFocus();
  });

  it("moves focus to a pressed row's heading even when the pane remounts", () => {
    const first = ready(thread());
    const { rerender } = renderWithIntl(
      <ThreadPane
        key={conversationId}
        listHref="/triage"
        thread={first}
        threadId={conversationId}
      />,
    );
    expect(screen.getByRole("heading", { level: 2 })).not.toHaveFocus();

    const otherId = "c0000000-0000-4000-8000-000000000099";
    const other = ready(
      thread(
        {},
        {
          candidate: { ...thread().candidate!, name: "Marcus Webb" },
          conversationId: otherId,
        },
      ),
    );
    refresher.explicitlyOpenedThreadId = otherId;
    rerender(
      <ThreadPane
        key={otherId}
        listHref="/triage"
        thread={other}
        threadId={otherId}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Marcus Webb" }),
    ).toHaveFocus();
  });

  it("leaves focus alone when a remount brings a thread nobody pressed", () => {
    const { rerender } = renderWithIntl(
      <ThreadPane
        key={conversationId}
        listHref="/triage"
        thread={ready(thread())}
        threadId={conversationId}
      />,
    );
    const otherId = "c0000000-0000-4000-8000-000000000099";
    rerender(
      <ThreadPane
        key={otherId}
        listHref="/triage"
        thread={ready(thread({}, { conversationId: otherId }))}
        threadId={otherId}
      />,
    );
    expect(screen.getByRole("heading", { level: 2 })).not.toHaveFocus();
  });

  it("draws a newer polled thread while the list is paused", () => {
    let deliver: (data: RefreshTriageThreadActionState) => void = () =>
      undefined;
    refresher.registerThreadPoll.mockImplementation(
      (_id: string, onData: typeof deliver) => {
        deliver = onData;
        return () => undefined;
      },
    );
    renderPane(ready(thread()));
    expect(refresher.registerThreadPoll).toHaveBeenCalledWith(
      conversationId,
      expect.anything(),
    );
    const again = message({
      body: "One more thing about timing.",
      direction: "inbound",
      occurredAt: "2026-09-16T10:05:00.000Z",
      senderDisplayName: "Dana Fox",
      senderKind: "candidate",
      stepCount: null,
      stepPosition: null,
    });
    act(() =>
      deliver(
        ready(
          thread({}, { messages: [message(), reply, again] }),
          "2026-09-16T10:05:30.000Z",
        ),
      ),
    );
    expect(screen.getByText("One more thing about timing.")).toBeVisible();
  });
});

async function chooseLabel(name: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "Label" }));
  const option = await screen.findByRole("option", { name });
  // Base UI commits a mouse selection only for a press that began on the item.
  fireEvent.pointerDown(option, { pointerType: "mouse" });
  fireEvent.click(option);
}

describe("relabel (TS13, TS14, TS33)", () => {
  it("confirms the move and saves the optional note separately", async () => {
    actions.relabelTriageThreadAction.mockResolvedValue({
      label: "not_interested",
      labelEventId: "e0000000-0000-4000-8000-000000000001",
      status: "relabelled",
      triageLockVersion: 5,
    });
    actions.annotateReplyLabelEventAction.mockResolvedValue({
      status: "annotated",
    });
    renderPane(ready(thread()));
    await chooseLabel("Not interested");

    expect(await screen.findByText("Moved to Not interested.")).toBeVisible();
    const call = actions.relabelTriageThreadAction.mock.calls[0]?.[0];
    expect(call).toMatchObject({
      conversationId,
      expectedLockVersion: 4,
      label: "not_interested",
    });
    expect(call.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/u);

    const note = screen.getByRole("textbox", { name: "Add a note (optional)" });
    fireEvent.change(note, { target: { value: "  happy where they are " } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect(await screen.findByText("Note saved.")).toBeVisible();
    expect(actions.annotateReplyLabelEventAction).toHaveBeenCalledWith({
      labelEventId: "e0000000-0000-4000-8000-000000000001",
      note: "happy where they are",
    });
  });

  it("names the last actor on a conflict and reloads to continue", async () => {
    actions.relabelTriageThreadAction.mockResolvedValue({
      lastActorDisplayName: "Omar",
      status: "conflict",
      triageLockVersion: 6,
    });
    renderPane(ready(thread()));
    await chooseLabel("Other");

    const label = screen.getByRole("combobox", { name: "Label" });
    await waitFor(() =>
      expect(label).toHaveAccessibleDescription(
        "Changed by Omar just now, reload to continue",
      ),
    );
    expect(label).toHaveAttribute("aria-disabled", "true");
    const submit = within(decisions()).getByRole("button", { name: "Submit" });
    expect(submit).toHaveAccessibleDescription(
      /^Changed by Omar just now\. Reload to continue\./u,
    );
    fireEvent.click(
      within(decisions()).getByRole("button", { name: "Reload" }),
    );
    expect(refresher.refreshNow).toHaveBeenCalledOnce();
    expect(label).toHaveAccessibleDescription("Set by the assistant");
  });

  it("keeps the key while retrying an unavailable save", async () => {
    actions.relabelTriageThreadAction.mockResolvedValue({
      code: "unavailable",
      status: "error",
    });
    renderPane(ready(thread()));
    await chooseLabel("Other");
    expect(
      await screen.findByText("That did not save. Try again."),
    ).toBeVisible();
    await chooseLabel("Other");
    await waitFor(() =>
      expect(actions.relabelTriageThreadAction).toHaveBeenCalledTimes(2),
    );
    const [first, second] = actions.relabelTriageThreadAction.mock.calls;
    expect(second?.[0].idempotencyKey).toBe(first?.[0].idempotencyKey);
  });
});

describe("tags and Classify again (TS22, TS30, flows L3–L6)", () => {
  it("saves an alternate address prefilled from the reply", async () => {
    actions.tagTriageThreadAction.mockResolvedValue({
      status: "tagged",
      triageLockVersion: 5,
    });
    const differs = {
      ...reply,
      addressDiffers: true,
      senderAddress: "dana.home@example.test",
    };
    renderPane(ready(thread({}, { messages: [message(), differs] })));

    fireEvent.click(
      screen.getByRole("button", { name: "More thread actions" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Add a tag" }));
    const popover = await screen.findByRole("dialog", { name: "Add a tag" });
    fireEvent.click(
      within(popover).getByRole("radio", { name: "Alternate address" }),
    );
    expect(
      within(popover).getByRole("textbox", { name: "Address they gave" }),
    ).toHaveValue("dana.home@example.test");
    fireEvent.click(within(popover).getByRole("button", { name: "Save tag" }));

    await waitFor(() =>
      expect(actions.tagTriageThreadAction).toHaveBeenCalledWith(
        expect.objectContaining({
          alternateAddress: "dana.home@example.test",
          conversationId,
          detail: null,
          expectedLockVersion: 4,
          type: "alternate_email",
        }),
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Add a tag" })).toBeNull(),
    );
  });

  it("refuses an address that is not one before sending", async () => {
    renderPane(ready(thread()));
    fireEvent.click(
      screen.getByRole("button", { name: "More thread actions" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Add a tag" }));
    const popover = await screen.findByRole("dialog", { name: "Add a tag" });
    fireEvent.click(
      within(popover).getByRole("radio", { name: "Alternate address" }),
    );
    fireEvent.change(
      within(popover).getByRole("textbox", { name: "Address they gave" }),
      { target: { value: "not an address" } },
    );
    fireEvent.click(within(popover).getByRole("button", { name: "Save tag" }));
    expect(
      await within(popover).findByText(
        "Enter an email address, like name@example.com.",
      ),
    ).toBeVisible();
    expect(actions.tagTriageThreadAction).not.toHaveBeenCalled();
  });

  it("shows a saved tag with Change tag", () => {
    renderPane(
      ready(
        thread(
          { edgeTag: "alternate_email" },
          {
            edgeTag: {
              alternateAddress: "amira.home@example.test",
              detail: null,
              taggedAt: generatedAt,
              taggedByDisplayName: "Hayk",
              type: "alternate_email",
            },
          },
        ),
      ),
    );
    expect(
      screen.getByText(
        "Tagged: alternate address · Reply to amira.home@example.test by hand if you want to continue there.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Change tag" })).toBeVisible();
  });

  it("names a classification that could not finish without repeating itself", () => {
    renderPane(
      ready(
        thread(
          {
            classificationState: "failed",
            currentLabel: null,
            currentLabelSource: null,
          },
          {
            classification: {
              attemptNumber: 1,
              errorCode: "provider_unknown_failure",
              jobLive: false,
              predictedLabel: null,
              rationale: null,
              state: "failed",
            },
          },
        ),
      ),
    );
    expect(
      screen.getByText(
        "Could not label this reply. You can set the label yourself.",
      ),
    ).toBeVisible();
  });

  it("offers Try again on a failed classification and reports the retry limit", async () => {
    actions.classifyAgainAction.mockResolvedValue({
      code: "retry_limit_reached",
      status: "error",
    });
    const failed = thread(
      {
        classificationState: "failed",
        currentLabel: null,
        currentLabelSource: null,
      },
      {
        classification: {
          attemptNumber: 1,
          errorCode: "provider_timeout",
          jobLive: false,
          predictedLabel: null,
          rationale: null,
          state: "failed",
        },
      },
    );
    renderPane(ready(failed));
    expect(
      screen.getByText(
        "Could not label this reply: it timed out. You can set the label yourself.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText(
        "Classify again was already tried three times. Set the label yourself.",
      ),
    ).toBeVisible();
    expect(actions.classifyAgainAction).toHaveBeenCalledWith({
      messageId: reply.messageId,
    });
  });
});

describe("the Unmatched workspace (§K, TS59)", () => {
  const unmatchedReply = message({
    body: "Is this role still open?",
    direction: "inbound",
    isReply: true,
    occurredAt: "2026-09-06T08:00:00.000Z",
    senderAddress: "jpatel.personal@example.test",
    senderDisplayName: "J.",
    senderKind: "unmatched_sender",
    stepCount: null,
    stepPosition: null,
  });
  const unmatched = thread(
    {
      classificationState: "not_requested",
      currentLabel: null,
      currentLabelSource: null,
      status: "unmatched",
    },
    {
      candidacyId: null,
      candidate: null,
      messages: [unmatchedReply],
      personId: null,
      sequence: { heldRoles: [], stoppedAt: null },
      subject: "Re: Founding sales at Warp",
    },
  );

  it("draws the reply with linking and dismissal off", () => {
    renderPane(ready(unmatched));
    const region = screen.getByRole("region", {
      name: "“J.” · jpatel.personal@example.test",
    });
    expect(region).toHaveTextContent(
      "Replied to sarah@example.test · Warp, Sr SDR · Sep 6",
    );
    expect(within(region).getByText("Unmatched")).toBeVisible();
    expect(
      screen.getByText(
        "Instantly could not tie this reply to anyone we wrote to. Link it to the right candidate, or mark it as not a candidate.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Label" })).toBeNull();
    expect(
      screen.getByRole("searchbox", { name: "Search candidates" }),
    ).toBeDisabled();
    expect(screen.getByText("Linking is not available yet.")).toBeVisible();
    const dismiss = within(decisions()).getByRole("button", {
      name: "Not a candidate",
    });
    expect(dismiss).toHaveAttribute("aria-disabled", "true");
    expect(dismiss).toHaveAccessibleDescription(
      "Linking is not available yet.",
    );
  });
});

describe("linking and dismissing an unmatched reply (§K, TS45–TS47, U1–U6)", () => {
  const phaseTwo = {
    closingDetails: true,
    replySend: false,
    submission: true,
    unmatchedLinking: true,
  } as const;
  const linkedId = "c0000000-0000-4000-8000-0000000000b1";
  const jay = {
    address: "jpatel.personal@example.test",
    candidacyId: "c0000000-0000-4000-8000-0000000000c1",
    currentTitle: "SDR II",
    name: "Jay Patel",
    sameAddress: true,
  };
  const jordan = {
    address: "jordan@example.test",
    candidacyId: "c0000000-0000-4000-8000-0000000000c2",
    currentTitle: null,
    name: "Jordan Patel",
    sameAddress: false,
  };
  const inbound = message({
    body: "Is this role still open?",
    direction: "inbound",
    isReply: true,
    occurredAt: "2026-09-06T08:00:00.000Z",
    senderAddress: "jpatel.personal@example.test",
    senderDisplayName: "J.",
    senderKind: "unmatched_sender",
    stepCount: null,
    stepPosition: null,
  });
  const linkable = thread(
    {
      classificationState: "not_requested",
      currentLabel: null,
      currentLabelSource: null,
      status: "unmatched",
    },
    {
      availability: phaseTwo,
      candidacyId: null,
      candidate: null,
      latestReplyMessageId: inbound.messageId,
      messages: [inbound],
      personId: null,
      sequence: { heldRoles: [], stoppedAt: null },
      subject: "Re: Founding sales at Warp",
    },
  );

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  function results() {
    return screen.findByRole("list", { name: "Published candidates" });
  }

  async function openConfirm(name: string) {
    const list = await results();
    const row = within(list)
      .getAllByRole("listitem")
      .find((item) => within(item).queryByText(name) !== null);
    if (row === undefined) throw new Error(`No row for ${name}`);
    fireEvent.click(within(row).getByRole("button", { name: `Link ${name}` }));
    return screen.findByRole("dialog", { name: `Link this reply to ${name}?` });
  }

  beforeEach(() => {
    unmatchedActions.searchUnmatchedLinkCandidatesAction.mockResolvedValue({
      candidates: [jay, jordan],
      status: "loaded",
    });
  });

  it("U1: lists the Role's candidates same address first and narrows by the query", async () => {
    renderPane(ready(linkable));
    const list = await results();
    const rows = within(list).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Jay Patel");
    expect(within(rows[0]!).getByText("Same address")).toBeVisible();
    expect(rows[0]).toHaveTextContent("SDR II · jpatel.personal@example.test");
    expect(within(rows[1]!).queryByText("Same address")).toBeNull();
    expect(screen.getByText("2 published candidates")).toHaveAttribute(
      "role",
      "status",
    );
    expect(
      unmatchedActions.searchUnmatchedLinkCandidatesAction,
    ).toHaveBeenCalledWith({ conversationId, query: null });
    expect(screen.queryByText("Linking is not available yet.")).toBeNull();

    unmatchedActions.searchUnmatchedLinkCandidatesAction.mockResolvedValue({
      candidates: [],
      status: "loaded",
    });
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search candidates" }),
      { target: { value: " zed " } },
    );
    expect(
      await screen.findByText(
        "No published candidate on this Role matches “zed”.",
        undefined,
        { timeout: 2_000 },
      ),
    ).toBeVisible();
    expect(
      unmatchedActions.searchUnmatchedLinkCandidatesAction,
    ).toHaveBeenLastCalledWith({ conversationId, query: "zed" });
  });

  it("says when the mailbox belongs to no Role", async () => {
    unmatchedActions.searchUnmatchedLinkCandidatesAction.mockResolvedValue({
      status: "role_unresolved",
    });
    renderPane(ready(linkable));
    expect(
      await screen.findByText(
        "This reply's mailbox belongs to no Role, so there is nobody to link it to.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("searchbox", { name: "Search candidates" }),
    ).toBeDisabled();
  });

  it("U2–U4: confirms, holds while Linking…, then follows the reply to its new thread", async () => {
    const answer = deferred<unknown>();
    unmatchedActions.linkUnmatchedReplyAction.mockReturnValue(answer.promise);
    renderPane(ready(linkable), conversationId);
    const dialog = await openConfirm("Jay Patel");
    expect(
      within(dialog).getByText(
        "Jay's sequence will be marked replied and stopped, the reply will be labelled, and this address is kept as evidence. This cannot be undone.",
      ),
    ).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Link" }));

    await waitFor(() =>
      expect(unmatchedActions.linkUnmatchedReplyAction).toHaveBeenCalledWith({
        candidacyId: jay.candidacyId,
        expectedLockVersion: 4,
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        replyMessageId: inbound.messageId,
      }),
    );
    expect(
      within(dialog).getByRole("button", { name: "Linking…" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();

    await act(async () => {
      answer.resolve({ conversationId: linkedId, status: "linked" });
      await answer.promise;
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const line = screen.getByText("Linked to Jay Patel.");
    expect(line).toHaveAttribute("role", "status");
    await waitFor(() => expect(line).toHaveFocus());
    expect(screen.getByRole("link", { name: "Open thread" })).toHaveAttribute(
      "href",
      `/triage?thread=${linkedId}`,
    );
  });

  it("keeps the confirmation when the refresh finds the old thread gone", async () => {
    unmatchedActions.linkUnmatchedReplyAction.mockResolvedValue({
      conversationId: linkedId,
      status: "linked",
    });
    const view = renderPane(ready(linkable));
    const dialog = await openConfirm("Jay Patel");
    fireEvent.click(within(dialog).getByRole("button", { name: "Link" }));
    expect(await screen.findByText("Linked to Jay Patel.")).toBeVisible();
    view.rerender(
      <ThreadPane
        listHref="/triage?tab=unmatched"
        thread={{ status: "not_found" }}
        threadId={conversationId}
      />,
    );
    expect(screen.getByText("Linked to Jay Patel.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open thread" })).toHaveAttribute(
      "href",
      `/triage?thread=${linkedId}`,
    );
  });

  it("keeps the unmatched thread drawn when other senders' replies stay in it", async () => {
    unmatchedActions.linkUnmatchedReplyAction.mockResolvedValue({
      conversationId: linkedId,
      status: "linked",
    });
    const view = renderPane(ready(linkable));
    const dialog = await openConfirm("Jay Patel");
    fireEvent.click(within(dialog).getByRole("button", { name: "Link" }));
    expect(await screen.findByText("Linked to Jay Patel.")).toBeVisible();
    const remaining = message({
      body: "Who gave you my address?",
      direction: "inbound",
      isReply: true,
      occurredAt: "2026-09-06T07:00:00.000Z",
      senderAddress: "someone.else@example.test",
      senderDisplayName: null,
      senderKind: "unmatched_sender",
      stepCount: null,
      stepPosition: null,
    });
    view.rerender(
      <ThreadPane
        listHref="/triage?tab=unmatched"
        thread={ready(
          { ...linkable, messages: [remaining], triageLockVersion: 5 },
          "2026-09-16T10:05:00.000Z",
        )}
        threadId={conversationId}
      />,
    );
    expect(screen.getByText("Linked to Jay Patel.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open thread" })).toHaveAttribute(
      "href",
      `/triage?thread=${linkedId}`,
    );
    expect(
      screen.getByRole("region", { name: "someone.else@example.test" }),
    ).toBeVisible();
    expect(
      within(decisions()).getByRole("button", { name: "Not a candidate" }),
    ).toBeVisible();
  });

  it.each([
    ["candidate_not_published", "Jay Patel is no longer published on Sr SDR."],
    [
      "candidate_not_on_role",
      "Jay Patel is not a candidate on the Role this reply's mailbox belongs to, so it cannot be linked here.",
    ],
    [
      "provider_connection_mismatch",
      "This reply came through a different Instantly connection from Jay Patel's sequence, so it cannot be linked here.",
    ],
    ["unavailable", "That did not save. Try again."],
    [
      "linkedin_control_incomplete",
      messages.Product.Triage.errors.linkedinControlIncomplete,
    ],
  ])("names the refusal %s in the confirm", async (code, text) => {
    unmatchedActions.linkUnmatchedReplyAction.mockResolvedValue({
      code,
      status: "error",
    });
    renderPane(ready(linkable));
    const dialog = await openConfirm("Jay Patel");
    fireEvent.click(within(dialog).getByRole("button", { name: "Link" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(text);
  });

  it("a link conflict names the Member and turns the card off", async () => {
    unmatchedActions.linkUnmatchedReplyAction.mockResolvedValue({
      lastActorDisplayName: "Omar",
      status: "conflict",
      triageLockVersion: 5,
    });
    renderPane(ready(linkable));
    const dialog = await openConfirm("Jay Patel");
    fireEvent.click(within(dialog).getByRole("button", { name: "Link" }));
    expect(
      await within(dialog).findByText(
        "Omar changed this thread since you opened it. Reload to continue.",
      ),
    ).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Link" })).toBeDisabled();
    // The modal confirm hides the rest of the page from the tree meanwhile.
    const dismiss = within(
      screen.getByRole("group", { hidden: true, name: "Decisions" }),
    ).getByRole("button", { hidden: true, name: "Not a candidate" });
    expect(dismiss).toHaveAttribute("aria-disabled", "true");
  });

  it("U5–U6: TS47 has no description, sends the note and closes on Dismissing…'s answer", async () => {
    const answer = deferred<unknown>();
    unmatchedActions.dismissUnmatchedReplyAction.mockReturnValue(
      answer.promise,
    );
    renderPane(ready(linkable));
    fireEvent.click(
      within(decisions()).getByRole("button", { name: "Not a candidate" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Not a candidate",
    });
    expect(dialog).not.toHaveAttribute("aria-describedby");
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Why (optional)" }),
      { target: { value: "Another agency's recruiter" } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Dismiss" }));
    await waitFor(() =>
      expect(unmatchedActions.dismissUnmatchedReplyAction).toHaveBeenCalledWith(
        {
          conversationId,
          expectedLockVersion: 4,
          idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
          note: "Another agency's recruiter",
        },
      ),
    );
    expect(
      within(dialog).getByRole("button", { name: "Dismissing…" }),
    ).toBeDisabled();
    await act(async () => {
      answer.resolve({ status: "dismissed", triageLockVersion: 5 });
      await answer.promise;
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("moves focus to the next row after a dismissal", async () => {
    unmatchedActions.dismissUnmatchedReplyAction.mockResolvedValue({
      status: "dismissed",
      triageLockVersion: 5,
    });
    renderWithIntl(
      <>
        <section aria-label="Reply list" data-slot="triage-list">
          <a data-triage-row={conversationId} href="/triage">
            J.
          </a>
          <a data-triage-row={linkedId} href="/triage">
            Next reply
          </a>
        </section>
        <ThreadPane
          listHref="/triage"
          thread={ready(linkable)}
          threadId={conversationId}
        />
      </>,
    );
    fireEvent.click(
      within(decisions()).getByRole("button", { name: "Not a candidate" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Next reply" })).toHaveFocus(),
    );
  });

  it("says why a note over 2,000 characters cannot be sent", async () => {
    renderPane(ready(linkable));
    fireEvent.click(
      within(decisions()).getByRole("button", { name: "Not a candidate" }),
    );
    const dialog = await screen.findByRole("dialog");
    const note = within(dialog).getByRole("textbox", {
      name: "Why (optional)",
    });
    fireEvent.change(note, { target: { value: "x".repeat(2_001) } });
    expect(note).toHaveAccessibleDescription(
      "2,001 / 2,000 Keep it to 2,000 characters or fewer.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Dismiss" }),
    ).toBeDisabled();
  });

  it("keeps the note on a dismissal conflict", async () => {
    unmatchedActions.dismissUnmatchedReplyAction.mockResolvedValue({
      lastActorDisplayName: null,
      status: "conflict",
      triageLockVersion: 5,
    });
    renderPane(ready(linkable));
    fireEvent.click(
      within(decisions()).getByRole("button", { name: "Not a candidate" }),
    );
    const dialog = await screen.findByRole("dialog");
    const note = within(dialog).getByRole("textbox", {
      name: "Why (optional)",
    });
    fireEvent.change(note, { target: { value: "Kept" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Dismiss" }));
    expect(
      await within(dialog).findByText(
        "This thread changed since you opened it. Reload to continue.",
      ),
    ).toBeVisible();
    expect(note).toHaveValue("Kept");
  });
});

describe("phase-2 decisions in the thread (§F, TS25, TS26, TS35)", () => {
  const phaseTwo = {
    closingDetails: true,
    replySend: false,
    submission: true,
    unmatchedLinking: true,
  } as const;
  const closedAt = "2026-09-04T09:00:00.000Z";

  function deliveryThread(
    status: SubmissionDeliveryView["status"],
    handledAt: string | null = closedAt,
  ): TriageRegionData<TriageThreadViewModel> {
    const withdrawn = status === "withdrawn";
    const delivered = status === "pending" || withdrawn;
    const view = thread(
      {
        closeOutcome: "submitted",
        handledAt,
        triageState: withdrawn ? "open" : "handled",
        reopenedAt: withdrawn ? generatedAt : null,
      },
      {
        actionRow: { ...thread().actionRow, submissionInFlight: !withdrawn },
        availability: phaseTwo,
        closing: {
          ...thread().closing,
          closeOutcome: "submitted",
          handledAt,
          handledByDisplayName: "Hayk",
          reopenedAt: withdrawn ? generatedAt : null,
          reopenedFromOutcome: withdrawn ? "submitted" : null,
        },
      },
    );
    const delivery: SubmissionDeliveryView = {
      submissionId: "c0000000-0000-4000-8000-000000000010",
      status,
      holdReason: status === "awaiting_delivery" ? "no_channel" : null,
      errorCode: status === "post_failed" ? "not_in_channel" : null,
      lockVersion: 2,
      companyName: "Warp",
      companySlug: "warp",
      channelStatus: "connected",
      channelHealthReason: null,
      cardUrl: delivered
        ? "https://synthetic.slack.com/archives/C0SYNTH/p123456"
        : null,
      postRequestedAt: closedAt,
      postedAt: delivered ? closedAt : null,
      transcriptPostedAt: delivered ? closedAt : null,
      withdrawnAt: withdrawn ? generatedAt : null,
      withdrawnByName: withdrawn ? "Hayk" : null,
    };
    return {
      status: "ready",
      view: toTriageThreadView(view, generatedAt, {
        clientDelivery: { status: "ready", delivery },
      }),
    };
  }

  it.each([closedAt, null])(
    "keeps attribution without awaiting delivery after a card receipt (%s)",
    (at) => {
      renderPane(deliveryThread("pending", at));
      expect(
        screen.getByRole("link", { name: "Open card in Slack" }),
      ).toBeVisible();
      expect(
        within(decisions()).getByText(
          at === null ? "Submitted by Hayk" : "Submitted by Hayk · Sep 4",
          { exact: true },
        ),
      ).toBeVisible();
      expect(decisions()).not.toHaveTextContent("awaiting client delivery");
    },
  );

  it.each(["awaiting_delivery", "posting", "post_failed"] as const)(
    "keeps the awaiting receipt while delivery is %s",
    (status) => {
      renderPane(deliveryThread(status));
      expect(decisions()).toHaveTextContent(
        "Submitted by Hayk · Sep 4 · awaiting client delivery",
      );
    },
  );

  it("does not claim delivery is awaiting while its projection is unavailable", () => {
    const data = deliveryThread("pending");
    if (data.status !== "ready") throw new Error("Synthetic thread missing.");
    renderPane({
      status: "ready",
      view: { ...data.view, clientDelivery: { status: "unavailable" } },
    });
    expect(decisions()).toHaveTextContent("Submitted by Hayk · Sep 4");
    expect(decisions()).not.toHaveTextContent("awaiting client delivery");
  });

  it("restores Submit for the protected reopened withdrawal state", () => {
    renderPane(deliveryThread("withdrawn"));
    expect(screen.getByText("Withdrawn by Hayk on Sep 16.")).toBeVisible();
    expect(
      within(decisions()).getByRole("button", { name: "Submit" }),
    ).not.toHaveAttribute("aria-disabled");
    expect(decisions()).not.toHaveTextContent("awaiting client delivery");
    expect(
      within(decisions()).queryByText(/Submitted by/u),
    ).not.toBeInTheDocument();
  });

  it("offers Submit, Decline and Not interested and keeps Reply off", () => {
    renderPane(
      ready(
        thread(
          {},
          {
            actionRow: { ...thread().actionRow, submissionInFlight: false },
            availability: phaseTwo,
          },
        ),
      ),
    );
    const region = decisions();
    for (const name of ["Submit", "Decline", "Not interested"]) {
      const button = within(region).getByRole("button", { name });
      expect(button).not.toHaveAttribute("aria-disabled");
      expect(button).not.toHaveAccessibleDescription();
    }
    const reply = within(region).getByRole("button", { name: "Reply" });
    expect(reply).toHaveAttribute("aria-disabled", "true");
    expect(reply).toHaveAccessibleDescription("Not available yet.");
    // A disabled decision opens nothing.
    fireEvent.click(reply);
    expect(screen.queryByRole("dialog")).toBeNull();
    // Not interested is last, set apart and never Decline's twin (V1-TRI-6).
    const buttons = within(region).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "Submit",
      "Decline",
      "Reply",
      "Not interested",
    ]);
    expect(buttons[3]).toHaveClass("ml-4", "text-destructive");
    expect(buttons[1]).not.toHaveClass("text-destructive");
  });

  it("opens the Submit dialog from the row and reads the note draft", async () => {
    submitActions.loadSubmitNoteDraftStateAction.mockResolvedValue({
      draft: { draft: null, kind: "idle" },
      included: {
        clientReviewEnabled: true,
        linkedinUrl: null,
        profileSnapshotAvailable: false,
        transcriptMessageCount: 2,
      },
      status: "loaded",
    });
    renderPane(
      ready(
        thread(
          {},
          {
            actionRow: { ...thread().actionRow, submissionInFlight: false },
            availability: phaseTwo,
          },
        ),
      ),
    );
    fireEvent.click(
      within(decisions()).getByRole("button", { name: "Submit" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Submit Dana Fox to Warp" }),
    ).toBeVisible();
    await waitFor(() =>
      expect(submitActions.loadSubmitNoteDraftStateAction).toHaveBeenCalledWith(
        conversationId,
      ),
    );
    expect(submitActions.requestSubmitNoteDraftAction).not.toHaveBeenCalled();
  });

  it("says why Submit and Not interested are off", () => {
    renderPane(
      ready(
        thread(
          {},
          {
            actionRow: { ...thread().actionRow, submissionInFlight: true },
            availability: phaseTwo,
            candidate: { ...thread().candidate!, suppressed: true },
          },
        ),
      ),
    );
    const region = decisions();
    expect(
      within(region).getByRole("button", { name: "Submit" }),
    ).toHaveAccessibleDescription(
      "Submit is off: a submission is already with the client.",
    );
    expect(
      within(region).getByRole("button", { name: "Not interested" }),
    ).toHaveAccessibleDescription(
      "Not interested is off: already suppressed at Warp.",
    );
    expect(
      within(region).getByRole("button", { name: "Decline" }),
    ).not.toHaveAttribute("aria-disabled");
  });

  it("names an inactive owner on Submit and the label, and leaves Decline and Not interested on", () => {
    renderPane(
      ready(
        thread(
          {},
          {
            availability: { ...phaseTwo, submission: false },
            ownerActive: false,
          },
        ),
      ),
    );
    const region = decisions();
    expect(
      within(region).getByRole("button", { name: "Submit" }),
    ).toHaveAccessibleDescription(
      "Submit and the intro are off: this Role or Company is inactive.",
    );
    for (const name of ["Decline", "Not interested"]) {
      expect(within(region).getByRole("button", { name })).not.toHaveAttribute(
        "aria-disabled",
      );
    }
    expect(
      screen.getByRole("combobox", { name: "Label" }),
    ).toHaveAccessibleDescription("This Role or Company is inactive.");
    expect(
      screen.queryByRole("button", { name: "More thread actions" }),
    ).toBeNull();
    expect(submitActions.loadSubmitNoteDraftStateAction).not.toHaveBeenCalled();
  });

  it("closes with the reason and shows every recorded reason (TS35)", async () => {
    renderPane(
      ready(
        thread(
          {
            closeOutcome: "not_interested",
            currentLabelSource: "member",
            handledAt: closedAt,
            triageState: "handled",
          },
          {
            availability: phaseTwo,
            closing: {
              ...thread().closing,
              chips: [
                { code: "happy_where_they_are", kind: "standard", label: null },
                { code: "bad_timing", kind: "standard", label: null },
              ],
              closeOutcome: "not_interested",
              closeReasonSource: "chip",
              closeReasonSummary: "happy_where_they_are",
              handledAt: closedAt,
              handledByDisplayName: "Hayk",
              text: "Just started a new role in June.",
            },
          },
        ),
      ),
    );
    const region = decisions();
    expect(region).toHaveTextContent(
      "Not interested · Hayk · Sep 4 · happy where they are",
    );
    fireEvent.click(
      within(region).getByRole("button", { name: "View reasons" }),
    );
    const popover = await screen.findByRole("dialog", {
      name: "Reasons recorded",
    });
    expect(within(popover).getByText("Happy where they are")).toBeVisible();
    expect(within(popover).getByText("Bad timing")).toBeVisible();
    expect(
      within(popover).getByText("Just started a new role in June."),
    ).toBeVisible();
  });

  it("links a reopened Not interested thread to the Company page (TS25)", () => {
    renderPane(
      ready(
        thread(
          {
            closeOutcome: "not_interested",
            handledAt: closedAt,
            reopenedAt: generatedAt,
            triageState: "unread",
          },
          {
            availability: phaseTwo,
            candidate: { ...thread().candidate!, suppressed: true },
            closing: {
              ...thread().closing,
              closeOutcome: "not_interested",
              handledAt: closedAt,
              handledByDisplayName: "Hayk",
              reopenedAt: generatedAt,
              reopenedFromOutcome: "not_interested",
            },
            companySlug: "warp",
          },
        ),
      ),
    );
    expect(
      screen.getByText(
        "Closed as Not interested by Hayk on Sep 4. Dana Fox is suppressed at Warp, so replies are off. Revoke the suppression on the Company page to write again.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open Company page" }),
    ).toHaveAttribute("href", "/companies/warp");
    const region = decisions();
    expect(
      within(region).getByRole("button", { name: "Reply" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      within(region).getByRole("button", { name: "Not interested" }),
    ).toHaveAccessibleDescription(
      "Not interested is off: already suppressed at Warp.",
    );
  });

  it("shows the submitted note from the banner (TS26)", async () => {
    renderPane(
      ready(
        thread(
          {
            closeOutcome: "submitted",
            currentLabelSource: "member",
            handledAt: closedAt,
            triageState: "handled",
          },
          {
            availability: phaseTwo,
            closing: {
              ...thread().closing,
              closeOutcome: "submitted",
              handledAt: closedAt,
              handledByDisplayName: "Hayk",
              submissionId: "c0000000-0000-4000-8000-000000000010",
              submissionNote: "Dana has run an SDR team of four.",
            },
          },
        ),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "View note" }));
    const popover = await screen.findByRole("dialog", { name: "Submit note" });
    expect(
      within(popover).getByText("Dana has run an SDR team of four."),
    ).toBeVisible();
    expect(within(decisions()).queryByRole("button")).toBeNull();
  });
});

describe("Decline and Not interested (§G, §H, flows D1–D5, N1–N3)", () => {
  const phaseTwo = {
    closingDetails: true,
    replySend: false,
    submission: true,
    unmatchedLinking: true,
  } as const;
  const antiPatternId = "c0000000-0000-4000-8000-0000000000a1";

  function decidable(overrides: Partial<TriageEmailThreadView> = {}) {
    return thread(
      {},
      {
        actionRow: { ...thread().actionRow, submissionInFlight: false },
        availability: phaseTwo,
        declineAntiPatterns: [
          { itemId: antiPatternId, text: "Agency background only" },
        ],
        ...overrides,
      },
    );
  }

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  async function openDecision(name: "Decline" | "Not interested") {
    fireEvent.click(within(decisions()).getByRole("button", { name }));
    return screen.findByRole("dialog");
  }

  it("TS36 offers the six reasons and the Role Brain's, off until one is given", async () => {
    renderPane(ready(decidable()));
    const dialog = await openDecision("Decline");
    expect(dialog).toHaveAccessibleName("Decline Dana Fox for Sr SDR");
    expect(dialog).toHaveAccessibleDescription(
      "A good reply, but not for this Role. Dana stays contactable for other Roles at Warp. Say why so the next person sees it.",
    );
    const reasons = within(dialog).getByRole("group", { name: "Reason" });
    for (const label of [
      "Too senior",
      "Too junior",
      "Wrong domain or industry",
      "Location does not work",
      "Comp expectations too far apart",
      "Not a fit for this Role",
    ]) {
      expect(
        within(reasons).getByRole("checkbox", { name: label }),
      ).toBeVisible();
    }
    expect(
      within(
        within(dialog).getByRole("group", { name: "From the Role Brain" }),
      ).getByRole("checkbox", { name: "Agency background only" }),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("textbox", { name: "Anything else" }),
    ).toHaveAttribute("placeholder", "Optional if you picked a reason above");
    const confirm = within(dialog).getByRole("button", { name: "Decline" });
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAccessibleDescription("Pick a reason or write one.");
    expect(within(dialog).queryByText(/suppress/u)).toBeNull();

    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Anything else" }),
      { target: { value: "  Needs an SDR  " } },
    );
    expect(confirm).toBeEnabled();
    expect(within(dialog).getByText("12 / 2,000")).toBeVisible();
  });

  function renderWithList(rowIds: readonly string[]) {
    return renderWithIntl(
      <>
        <div role="tablist" aria-label="Reply categories">
          <a aria-selected="true" href="/triage" role="tab">
            Interested
          </a>
        </div>
        <section aria-label="Reply list" data-slot="triage-list">
          {rowIds.map((id) => (
            <a data-triage-row={id} href={`/triage?thread=${id}`} key={id}>
              {id === conversationId ? "Dana Fox" : "Next candidate"}
            </a>
          ))}
        </section>
        <ThreadPane
          listHref="/triage"
          thread={ready(decidable())}
          threadId={conversationId}
        />
      </>,
    );
  }

  async function declineWithReason() {
    decisionActions.declineTriageThreadAction.mockResolvedValue({
      status: "declined",
      triageLockVersion: 5,
    });
    const dialog = await openDecision("Decline");
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "Too senior" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }

  it("moves focus to the next row after a decision", async () => {
    renderWithList([conversationId, "c0000000-0000-4000-8000-0000000000b2"]);
    await declineWithReason();
    await waitFor(() =>
      expect(
        screen.getByRole("link", { name: "Next candidate" }),
      ).toHaveFocus(),
    );
  });

  it("moves focus to the tab when no row follows", async () => {
    renderWithList(["c0000000-0000-4000-8000-0000000000b0", conversationId]);
    await declineWithReason();
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Interested" })).toHaveFocus(),
    );
  });

  it("says why text over 2,000 characters cannot be sent", async () => {
    renderPane(ready(decidable()));
    const dialog = await openDecision("Decline");
    const words = within(dialog).getByRole("textbox", {
      name: "Anything else",
    });
    fireEvent.change(words, { target: { value: "x".repeat(2_001) } });
    expect(words).toHaveAttribute("aria-invalid", "true");
    expect(words).toHaveAccessibleDescription(
      "2,001 / 2,000 Keep it to 2,000 characters or fewer.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Decline" }),
    ).toBeDisabled();
  });

  it("omits the Role Brain group when the Brain has no anti-patterns", async () => {
    renderPane(ready(decidable({ declineAntiPatterns: [] })));
    const dialog = await openDecision("Decline");
    expect(within(dialog).queryByText("From the Role Brain")).toBeNull();
  });

  it("flows D2–D3: sends the reasons in listed order, holds the dialog while Declining…", async () => {
    const answer = deferred<unknown>();
    decisionActions.declineTriageThreadAction.mockReturnValue(answer.promise);
    renderPane(ready(decidable()));
    const dialog = await openDecision("Decline");
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "Agency background only" }),
    );
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "Too senior" }),
    );
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Anything else" }),
      { target: { value: "Strong AE profile" } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Decline" }));

    await waitFor(() =>
      expect(decisionActions.declineTriageThreadAction).toHaveBeenCalledWith({
        chips: ["too_senior", antiPatternId],
        conversationId,
        expectedLockVersion: 4,
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        text: "Strong AE profile",
      }),
    );
    expect(
      within(dialog).getByRole("button", { name: "Declining…" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();

    await act(async () => {
      answer.resolve({ status: "declined", triageLockVersion: 5 });
      await answer.promise;
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("flow D4: a conflict keeps the reasons, names the Member and reloads", async () => {
    decisionActions.declineTriageThreadAction.mockResolvedValue({
      lastActorDisplayName: "Omar",
      status: "conflict",
      triageLockVersion: 5,
    });
    const view = renderPane(ready(decidable()));
    const dialog = await openDecision("Decline");
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "Too junior" }),
    );
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Anything else" }),
      { target: { value: "Kept after refusal" } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Decline" }));

    expect(
      await within(dialog).findByText(
        "Omar changed this thread since you opened it. Reload to continue.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("textbox", { name: "Anything else" }),
    ).toHaveValue("Kept after refusal");
    expect(
      within(dialog).getByRole("checkbox", { name: "Too junior" }),
    ).toBeChecked();
    expect(
      within(dialog).getByRole("button", { name: "Decline" }),
    ).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Reload" }));
    expect(refresher.refreshNow).toHaveBeenCalled();
    expect(
      within(dialog).queryByText(/changed this thread since you opened it/u),
    ).toBeNull();
    // Still the refused version: pressing again would only conflict again.
    expect(
      within(dialog).getByRole("button", { name: "Decline" }),
    ).toBeDisabled();

    view.rerender(
      <ThreadPane
        listHref="/triage"
        thread={ready(decidable({ triageLockVersion: 5 }))}
        threadId={conversationId}
      />,
    );
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Decline",
      }),
    ).toBeEnabled();
    expect(
      within(screen.getByRole("dialog")).getByRole("textbox", {
        name: "Anything else",
      }),
    ).toHaveValue("Kept after refusal");
  });

  it("keeps the key while retrying an unavailable decline", async () => {
    decisionActions.declineTriageThreadAction.mockResolvedValue({
      code: "unavailable",
      status: "error",
    });
    renderPane(ready(decidable()));
    const dialog = await openDecision("Decline");
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "Too senior" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Decline" }));
    expect(
      await within(dialog).findByText("That did not save. Try again."),
    ).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Decline" }));
    await waitFor(() =>
      expect(decisionActions.declineTriageThreadAction).toHaveBeenCalledTimes(
        2,
      ),
    );
    const [first, second] =
      decisionActions.declineTriageThreadAction.mock.calls;
    expect(second?.[0].idempotencyKey).toBe(first?.[0].idempotencyKey);
  });

  it("TS38 reads differently from Decline and keeps the words on a refusal", async () => {
    decisionActions.closeTriageThreadNotInterestedAction.mockResolvedValue({
      code: "no_suppression_identifier",
      status: "error",
    });
    renderPane(ready(decidable()));
    const dialog = await openDecision("Not interested");
    expect(dialog).toHaveAccessibleName("Close as not interested");
    expect(dialog).toHaveAccessibleDescription(
      "Dana said no. This closes the thread and suppresses Dana across every Warp Role. Record what they said, in their words.",
    );
    const said = within(dialog).getByRole("group", { name: "What they said" });
    for (const label of [
      "Comp too low",
      "Happy where they are",
      "Not looking",
      "Wrong location",
      "Wrong seniority",
      "Bad timing",
    ]) {
      expect(within(said).getByRole("checkbox", { name: label })).toBeVisible();
    }
    expect(within(dialog).queryByText("From the Role Brain")).toBeNull();
    expect(
      within(dialog).getByText(
        "Sending to Dana stops now at Warp. Instantly will confirm the stop shortly.",
      ),
    ).toBeVisible();
    const words = within(dialog).getByRole("textbox", {
      name: "In their words",
    });
    expect(words).toHaveAttribute(
      "placeholder",
      "Quote or paraphrase what they said",
    );
    const confirm = within(dialog).getByRole("button", {
      name: "Close and suppress",
    });
    expect(confirm).toBeDisabled();

    fireEvent.change(words, { target: { value: "I'm happy at Plaid." } });
    fireEvent.click(confirm);
    expect(
      await within(dialog).findByText(
        "You cannot close this as not interested: Dana Fox has no email address or LinkedIn on file, so there is nothing to suppress. Decline instead.",
      ),
    ).toBeVisible();
    expect(words).toHaveValue("I'm happy at Plaid.");
    expect(
      decisionActions.closeTriageThreadNotInterestedAction,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ chips: [], text: "I'm happy at Plaid." }),
    );
    expect(decisionActions.declineTriageThreadAction).not.toHaveBeenCalled();
  });

  it("flow N3: Closing and suppressing… then the dialog closes on the answer", async () => {
    const answer = deferred<unknown>();
    decisionActions.closeTriageThreadNotInterestedAction.mockReturnValue(
      answer.promise,
    );
    renderPane(ready(decidable()));
    const dialog = await openDecision("Not interested");
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "Not looking" }),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Close and suppress" }),
    );
    expect(
      await within(dialog).findByRole("button", {
        name: "Closing and suppressing…",
      }),
    ).toBeDisabled();
    await act(async () => {
      answer.resolve({ status: "closed_not_interested", triageLockVersion: 5 });
      await answer.promise;
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("a thread another Member already closed refreshes instead of refusing", async () => {
    decisionActions.declineTriageThreadAction.mockResolvedValue({
      status: "stale",
    });
    renderPane(ready(decidable()));
    const dialog = await openDecision("Decline");
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "Too senior" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(refresher.refreshNow).toHaveBeenCalled();
  });
});

describe("Reply (§J, TS29, TS57, TS58, flows R1, R7–R9, R11)", () => {
  const sendId = "c0000000-0000-4000-8000-0000000000aa";

  function replyThread(
    actionRow: Partial<TriageThreadActionRow> = {},
    overrides: Partial<TriageEmailThreadView> = {},
  ): TriageEmailThreadView {
    return thread(
      { currentLabelSource: "member" },
      {
        actionRow: {
          latestReplySend: null,
          introSendEligible: false,
          mailboxUsable: true,
          providerConnected: true,
          recipientSuppressed: false,
          recipientUnverified: false,
          replyComposer: {
            answerableReplyMessageId: reply.messageId,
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
          ...actionRow,
        },
        availability: {
          closingDetails: true,
          replySend: true,
          submission: true,
          unmatchedLinking: true,
        },
        ...overrides,
      },
    );
  }

  function readyReply(
    view: TriageThreadView,
    replySendEnabled = true,
  ): TriageRegionData<TriageThreadViewModel> {
    return {
      status: "ready",
      view: toTriageThreadView(view, generatedAt, { replySendEnabled }),
    };
  }

  function send(
    overrides: Partial<NonNullable<TriageThreadActionRow["latestReplySend"]>>,
  ): NonNullable<TriageThreadActionRow["latestReplySend"]> {
    return {
      ambiguous: false,
      bodyText: null,
      isIntro: false,
      createdAt: generatedAt,
      errorCode: null,
      live: false,
      onThisThread: true,
      sendId,
      sentAt: null,
      sentByMemberDisplayName: "Hayk",
      status: "queued",
      ...overrides,
    };
  }

  function replyButton() {
    return within(decisions()).getByRole("button", { name: "Reply" });
  }

  function composer() {
    return screen.queryByRole("group", { name: "Reply to Dana Fox" });
  }

  beforeEach(() => {
    replyActions.loadReplyDraftStateAction.mockResolvedValue({
      draft: { draft: null, kind: "drafting" },
      status: "loaded",
    });
  });

  it("R1: Reply opens the composer above the row, and Discard returns focus to Reply", async () => {
    renderPane(readyReply(replyThread()));
    expect(replyButton()).not.toHaveAttribute("aria-disabled");
    expect(composer()).toBeNull();

    fireEvent.click(replyButton());
    const opened = composer();
    expect(opened).not.toBeNull();
    await waitFor(() =>
      expect(
        within(opened as HTMLElement).getByRole("textbox", {
          name: "Your reply",
        }),
      ).toHaveFocus(),
    );
    expect(decisions()).toBeVisible();

    fireEvent.click(
      within(opened as HTMLElement).getByRole("button", { name: "Discard" }),
    );
    expect(composer()).toBeNull();
    await waitFor(() => expect(replyButton()).toHaveFocus());
    expect(replyActions.sendTriageReplyAction).not.toHaveBeenCalled();
  });

  it("R7: a queued send collapses the composer and reads the thread again", async () => {
    replyActions.sendTriageReplyAction.mockResolvedValue({ status: "queued" });
    renderPane(readyReply(replyThread()));
    fireEvent.click(replyButton());
    const opened = composer() as HTMLElement;
    fireEvent.click(
      within(opened).getByRole("button", { name: "Write it myself" }),
    );
    fireEvent.change(
      within(opened).getByRole("textbox", { name: "Your reply" }),
      {
        target: { value: "Tuesday at ten works." },
      },
    );
    fireEvent.click(within(opened).getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(composer()).toBeNull());
    expect(refresher.refreshNow).toHaveBeenCalled();
    await waitFor(() => expect(replyButton()).toHaveFocus());
  });

  it("TS57: Sending your reply… with Reply off and its reason", () => {
    renderPane(
      readyReply(
        replyThread({
          latestReplySend: send({ live: true, status: "queued" }),
        }),
      ),
    );
    expect(screen.getByText("Sending your reply…")).toBeVisible();
    expect(replyButton()).toHaveAttribute("aria-disabled", "true");
    expect(replyButton()).toHaveAccessibleDescription(
      "Reply is off while we confirm the last one.",
    );
    fireEvent.click(replyButton());
    expect(composer()).toBeNull();
  });

  it("TS29 and TS44: a lost provider answer keeps Reply off", () => {
    renderPane(
      readyReply(
        replyThread({
          latestReplySend: send({
            ambiguous: true,
            live: true,
            status: "ambiguous",
          }),
        }),
      ),
    );
    expect(
      screen.getByText(
        "Your reply may have been sent. We are checking with Instantly and will not send it twice.",
      ),
    ).toBeVisible();
    expect(screen.queryByText("Sending your reply…")).toBeNull();
    expect(replyButton()).toHaveAccessibleDescription(
      "Reply is off while we confirm the last one.",
    );
  });

  it("R8: the sent reply appears in the history with the Member who sent it", () => {
    const sent = message({
      body: "Tuesday at ten works.\n\nSarah Chen\nHead of Talent @ Warp",
      occurredAt: "2026-09-05T10:00:00.000Z",
      // The mailbox rides the `from` participant of a Member-attributed reply,
      // which the read projects here; the thread carries no receiving address.
      senderAddress: "sarah@warpcareers.example",
      senderDisplayName: "Hayk",
      senderKind: "member",
      stepCount: null,
      stepPosition: null,
    });
    renderPane(
      readyReply(
        replyThread(
          {
            latestReplySend: send({
              sentAt: "2026-09-05T10:00:00.000Z",
              status: "sent",
            }),
          },
          {
            messages: [message(), reply, sent],
            receivingMailboxAddress: null,
          },
        ),
      ),
    );
    expect(
      screen.getByText(
        "Sarah Chen · sarah@warpcareers.example · Sep 5 · Reply sent by Hayk",
      ),
    ).toBeVisible();
    expect(screen.queryByText("Sending your reply…")).toBeNull();
    expect(replyButton()).not.toHaveAttribute("aria-disabled");
  });

  const refusedSend = () =>
    send({
      bodyText: "Tuesday at ten works.",
      errorCode: "person_suppressed",
      status: "refused",
    });
  const refusedLine =
    "Your reply was not sent: Dana is suppressed at Warp. Your text is kept below.";

  it("R9 and TS58: a refused send offers Edit and resend, which opens the composer holding the text", async () => {
    renderPane(
      readyReply(
        replyThread(
          { latestReplySend: refusedSend() },
          {
            candidate: {
              currentCompanyName: "Plaid",
              currentTitle: "SDR II",
              name: "Dana Fox",
              suppressed: true,
            },
          },
        ),
      ),
    );
    expect(screen.getByText(refusedLine)).toBeVisible();
    // Never reopened by a read: a reload after Discard shows only the banner.
    expect(composer()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit and resend" }));
    const opened = composer() as HTMLElement;
    const text = within(opened).getByRole("textbox", { name: "Your reply" });
    expect(text).toHaveValue("Tuesday at ten works.");
    await waitFor(() => expect(text).toHaveFocus());
    expect(
      screen.queryByRole("button", { name: "Edit and resend" }),
    ).toBeNull();
    expect(replyActions.requestReplyDraftAction).not.toHaveBeenCalled();
    const sendReply = within(opened).getByRole("button", {
      name: "Send reply",
    });
    expect(sendReply).toBeDisabled();
    expect(sendReply).toHaveAccessibleDescription(
      "This does not restart the sequence. Suppression is checked again before this goes out. Reply is off: this person is suppressed at Warp.",
    );

    fireEvent.click(within(opened).getByRole("button", { name: "Discard" }));
    expect(composer()).toBeNull();
    expect(screen.queryByText(refusedLine)).toBeNull();
  });

  it("says the reply was not sent on a closed thread without promising kept text", () => {
    renderPane(
      readyReply(
        replyThread(
          {
            latestReplySend: send({
              bodyText: "Tuesday at ten works.",
              errorCode: "thread_closed",
              status: "refused",
            }),
          },
          {
            facts: {
              ...facts({ currentLabelSource: "member" }),
              closeOutcome: "declined",
              handledAt: generatedAt,
              triageState: "handled",
            },
          },
        ),
      ),
    );
    expect(
      screen.getByText(
        "Your reply was not sent: you closed the thread before it went out.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Edit and resend" }),
    ).toBeNull();
  });

  it("keeps a Member's typing when another Member's send on the thread fails", async () => {
    const { rerender } = renderPane(readyReply(replyThread()));
    fireEvent.click(replyButton());
    const opened = composer() as HTMLElement;
    fireEvent.click(
      await within(opened).findByRole("button", { name: "Write it myself" }),
    );
    fireEvent.change(
      within(opened).getByRole("textbox", { name: "Your reply" }),
      { target: { value: "My own words." } },
    );

    rerender(
      <ThreadPane
        listHref="/triage"
        thread={{
          status: "ready",
          view: toTriageThreadView(
            replyThread({ latestReplySend: refusedSend() }),
            "2026-09-16T10:05:00.000Z",
            { replySendEnabled: true },
          ),
        }}
        threadId={conversationId}
      />,
    );
    expect(screen.getByText(refusedLine)).toBeVisible();
    expect(
      within(composer() as HTMLElement).getByRole("textbox", {
        name: "Your reply",
      }),
    ).toHaveValue("My own words.");
  });

  it.each([
    [
      "the gate is off",
      replyThread(),
      false,
      "Reply is off: Provena cannot send replies yet. Reply from sarah@warpcareers.example by hand to answer them.",
    ],
    [
      "the gate is off and the thread resolves no mailbox",
      replyThread({ replyComposer: null }),
      false,
      "Reply is off: Provena cannot send replies yet. Reply from the mailbox this thread came through by hand to answer them.",
    ],
    [
      "the mailbox is unusable",
      replyThread({ mailboxUsable: false }),
      true,
      "Reply is off: this mailbox is not usable.",
    ],
    [
      "Instantly is disconnected",
      replyThread({ providerConnected: false }),
      true,
      "Reply is off: Instantly is not connected.",
    ],
    [
      "the recipient is unverified",
      replyThread({ recipientUnverified: true }),
      true,
      "Reply is off: they wrote from an address we never wrote to, so suppression cannot be checked.",
    ],
    [
      "a sibling thread's send is live",
      replyThread({ replySendBlockedBySiblingThread: true }),
      true,
      "Reply is off while we confirm a reply on another thread with this candidate.",
    ],
  ] as const)("keeps Reply off when %s", (_, view, enabled, reason) => {
    renderPane(readyReply(view, enabled));
    expect(replyButton()).toHaveAttribute("aria-disabled", "true");
    expect(replyButton()).toHaveAccessibleDescription(reason);
    expect(within(decisions()).getByText(reason)).toBeVisible();
  });
});

describe("approved client intro in Triage (OS24–OS27)", () => {
  const submissionId = "c0000000-0000-4000-8000-000000000010";
  const sendId = "c0000000-0000-4000-8000-0000000000bb";
  const schedulingUrl = "https://synthetic.example.invalid/schedule";
  const approved: SubmissionClientState = {
    submissionId,
    candidacyId: "c0000000-0000-4000-8000-000000000001",
    conversationId,
    roleId,
    companyId: "c0000000-0000-4000-8000-000000000002",
    companyName: "Warp",
    candidateName: "Dana Fox",
    roleTitle: "Sr SDR",
    status: "approved",
    lockVersion: 4,
    postedAt: generatedAt,
    decidedAt: generatedAt,
    cardUrl: null,
    roleBrainVersionId: roleId,
    decision: {
      id: "c0000000-0000-4000-8000-000000000011",
      decision: "approve",
      externalActorId: "c0000000-0000-4000-8000-000000000012",
      actorName: "Jane Doe",
      workspaceId: "T0SYNTH",
      occurredAt: generatedAt,
      note: null,
      reasonCodes: [],
      reasonLabels: [],
      roleBrainVersionId: roleId,
    },
    correction: null,
    messages: [],
    messagesTruncated: false,
  };

  function introThread(
    actionOverrides: Partial<TriageThreadActionRow> = {},
    overrides: Partial<TriageEmailThreadView> = {},
  ): TriageEmailThreadView {
    const base = thread({
      closeOutcome: "submitted",
      currentLabelSource: "member",
      handledAt: generatedAt,
      triageState: "handled",
    });
    return {
      ...base,
      actionRow: {
        ...base.actionRow,
        introSendEligible: true,
        mailboxUsable: true,
        providerConnected: true,
        recipientSuppressed: false,
        recipientUnverified: false,
        replyComposer: {
          answerableReplyMessageId: reply.messageId,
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
        ...actionOverrides,
      },
      availability: {
        closingDetails: true,
        replySend: true,
        submission: true,
        unmatchedLinking: true,
      },
      closing: {
        ...base.closing,
        closeOutcome: "submitted",
        handledAt: generatedAt,
        handledByDisplayName: "Hayk",
        submissionId,
        submissionNote: "Ready for review",
      },
      roleSchedulingUrl: schedulingUrl,
      ...overrides,
    };
  }

  function introSend(
    overrides: Partial<NonNullable<TriageThreadActionRow["latestReplySend"]>>,
  ): NonNullable<TriageThreadActionRow["latestReplySend"]> {
    return {
      ambiguous: false,
      bodyText: null,
      createdAt: generatedAt,
      errorCode: null,
      isIntro: true,
      live: false,
      onThisThread: true,
      sendId,
      sentAt: null,
      sentByMemberDisplayName: "Hayk",
      status: "queued",
      ...overrides,
    };
  }

  function data(view: TriageThreadView) {
    return {
      status: "ready" as const,
      view: toTriageThreadView(view, generatedAt, {
        clientState: approved,
        replySendEnabled: true,
      }),
    };
  }

  function composer() {
    return screen.queryByRole("group", { name: "Reply to Dana Fox" });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    replyActions.loadReplyDraftStateAction.mockResolvedValue({
      draft: { draft: null, kind: "drafting" },
      status: "loaded",
    });
  });

  it("opens the approved handled thread with the editable intro template and no other decisions", () => {
    renderPane(data(introThread()));
    const opened = composer() as HTMLElement;
    expect(opened).not.toBeNull();
    expect(
      within(opened).getByRole("textbox", { name: "Your reply" }),
    ).toHaveValue(
      `Hi Dana, good news — Warp would like to meet you. You can pick a time that suits you here: ${schedulingUrl}. Looking forward to it, Sarah`,
    );
    expect(within(opened).getByText("Intro from the template")).toBeVisible();
    expect(within(opened).getByText("Edit freely")).toBeVisible();
    expect(screen.getByText("Send the intro below.")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Decisions" })).toBeNull();
    expect(replyActions.requestReplyDraftAction).not.toHaveBeenCalled();
  });

  it("does not offer an intro when the submission's Company becomes inactive", () => {
    renderPane(
      data(
        introThread(
          {},
          {
            availability: {
              closingDetails: true,
              replySend: true,
              submission: false,
              unmatchedLinking: true,
            },
            ownerActive: false,
          },
        ),
      ),
    );
    expect(composer()).toBeNull();
    expect(screen.queryByText("Send the intro below.")).toBeNull();
  });

  it("opens an empty intro when the Role has no scheduling link", () => {
    renderPane(data(introThread({}, { roleSchedulingUrl: null })));
    expect(
      within(composer() as HTMLElement).getByRole("textbox", {
        name: "Your reply",
      }),
    ).toHaveValue("");
    expect(
      screen.getByText("This Role has no scheduling link yet."),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Add one on the Role overview" }),
    ).toHaveAttribute("href", `/roles/${roleId}`);
  });

  it("queues the intro once and keeps the composer closed while delivery is live", async () => {
    replyActions.sendTriageReplyAction.mockResolvedValue({ status: "queued" });
    const view = renderPane(data(introThread()));
    fireEvent.click(
      within(composer() as HTMLElement).getByRole("button", {
        name: "Send reply",
      }),
    );
    await waitFor(() => expect(composer()).toBeNull());
    expect(replyActions.sendTriageReplyAction).toHaveBeenCalledWith(
      expect.objectContaining({ intro: true }),
    );
    expect(refresher.refreshNow).toHaveBeenCalled();
    view.rerender(
      <ThreadPane
        listHref="/triage"
        thread={data(
          introThread({
            latestReplySend: introSend({ live: true, status: "queued" }),
          }),
        )}
        threadId={conversationId}
      />,
    );
    expect(composer()).toBeNull();
    expect(screen.getByText("Sending your reply…")).toBeVisible();
  });

  it.each([
    [
      "ambiguous",
      introSend({ ambiguous: true, live: true, status: "ambiguous" }),
    ],
    [
      "unknown",
      introSend({ errorCode: "provider_outcome_unknown", status: "failed" }),
    ],
  ] as const)(
    "does not auto-open a second intro for %s outcome",
    (_kind, send) => {
      renderPane(data(introThread({ latestReplySend: send })));
      expect(composer()).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Edit and resend" }),
      ).toBeNull();
      expect(screen.queryByRole("group", { name: "Decisions" })).toBeNull();
    },
  );

  it("reopens a failed intro with saved text and preserves intro intent on retry", async () => {
    replyActions.sendTriageReplyAction.mockResolvedValue({ status: "queued" });
    renderPane(
      data(
        introThread({
          latestReplySend: introSend({
            bodyText: "Saved approved intro body.",
            errorCode: "provider_unauthorized",
            status: "refused",
          }),
        }),
      ),
    );
    const opened = composer() as HTMLElement;
    expect(
      within(opened).getByRole("textbox", { name: "Your reply" }),
    ).toHaveValue("Saved approved intro body.");
    expect(
      screen.queryByRole("button", { name: "Edit and resend" }),
    ).toBeNull();
    expect(within(opened).getByText("Intro from the template")).toBeVisible();
    fireEvent.click(within(opened).getByRole("button", { name: "Send reply" }));
    await waitFor(() =>
      expect(replyActions.sendTriageReplyAction).toHaveBeenCalledWith(
        expect.objectContaining({
          bodyText: "Saved approved intro body.",
          intro: true,
        }),
      ),
    );
  });

  it("returns to a plain Reply after the intro was sent and the candidate wrote again", async () => {
    const later = introThread(
      {
        introSendEligible: false,
        latestReplySend: introSend({ sentAt: generatedAt, status: "sent" }),
      },
      {
        introSentAt: generatedAt,
        facts: facts({
          closeOutcome: "submitted",
          currentLabelSource: "member",
          handledAt: generatedAt,
          reopenedAt: "2026-09-16T11:00:00.000Z",
          triageState: "open",
        }),
      },
    );
    renderPane(data(later));
    expect(composer()).toBeNull();
    expect(
      within(decisions()).getByRole("button", { name: "Submit" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      within(decisions()).getByText(
        "Submit is off: the intro was sent. Reply here to answer a later message.",
      ),
    ).toBeVisible();
    fireEvent.click(within(decisions()).getByRole("button", { name: "Reply" }));
    const opened = composer() as HTMLElement;
    expect(opened).not.toBeNull();
    expect(within(opened).queryByText("Intro from the template")).toBeNull();
    expect(screen.queryByText("Send the intro below.")).toBeNull();
    fireEvent.click(
      await within(opened).findByRole("button", { name: "Write it myself" }),
    );
    fireEvent.change(
      within(opened).getByRole("textbox", { name: "Your reply" }),
      {
        target: { value: "Happy to answer your follow-up." },
      },
    );
    replyActions.sendTriageReplyAction.mockResolvedValue({ status: "queued" });
    fireEvent.click(within(opened).getByRole("button", { name: "Send reply" }));
    await waitFor(() =>
      expect(replyActions.sendTriageReplyAction).toHaveBeenCalledWith(
        expect.objectContaining({ intro: false }),
      ),
    );
  });
});

describe("stored sequence HTML presentation", () => {
  function renderedBodies(messages: readonly TriageThreadMessage[]) {
    const stored = thread({}, { messages });
    return renderPane({
      status: "ready",
      view: {
        ...toTriageThreadView(stored, generatedAt),
        messageBodies: toTriageMessageBodies(stored.messages),
      },
    });
  }

  it("renders real sanitized paragraphs, lists and links while retaining plain quoted replies", () => {
    const body =
      '<p>Hello Dana<br><br>Welcome.</p><p>Read <a href="https://example.test/role">the role</a>.</p><ul><li>First detail</li><li>Second detail</li></ul>';
    const sequence = message({ body });
    const { container } = renderedBodies([sequence, reply]);
    expect(screen.getByRole("link", { name: "the role" })).toHaveAttribute(
      "href",
      "https://example.test/role",
    );
    expect(screen.getByText("First detail").closest("li")).not.toBeNull();
    expect(
      screen.getByText("Welcome.", { exact: false }).closest("p"),
    ).not.toBeNull();
    expect(
      screen
        .getByText("Welcome.", { exact: false })
        .closest("p")
        ?.querySelectorAll("br"),
    ).toHaveLength(2);
    expect(container.textContent).not.toContain("<p>");
    expect(
      screen.getByRole("button", { name: "Show quoted text" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(sequence.body).toBe(body);
  });

  it("preserves literal blank lines and single-line closings in plain replies", () => {
    const body = "Hello Sarah,\n\nYes, interested.\n\nThanks\nDana";
    const { container } = renderedBodies([message(), { ...reply, body }]);
    const paragraph = Array.from(container.querySelectorAll("p")).find(
      (element) => element.textContent === body,
    );
    expect(paragraph).toBeDefined();
    expect(paragraph).toHaveClass("whitespace-pre-wrap");
  });

  it("never reactivates script, image or event attributes from stored HTML", () => {
    const { container } = renderedBodies([
      message({
        body: '<p onclick="alert(1)">Hello<script>alert(2)</script><img src="https://example.test/pixel" onerror="alert(3)"><a href="https://example.test/safe" onclick="alert(4)">Safe link</a></p>',
      }),
    ]);
    expect(
      container.querySelector("script, img, [onclick], [onerror]"),
    ).toBeNull();
    expect(screen.getByRole("link", { name: "Safe link" })).toHaveAttribute(
      "href",
      "https://example.test/safe",
    );
    expect(container.textContent).not.toContain("alert(2)");
  });

  it("keeps refused links as escaped text and unavailable bodies unavailable", () => {
    const raw = '<p><a href="javascript:alert(1)">Unsafe link</a></p>';
    const { container } = renderedBodies([
      message({ body: raw }),
      message({ body: null, contentAvailable: false }),
    ]);
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(screen.getByText(raw)).toBeVisible();
    expect(
      screen.getByText(
        "Message content not yet available. It usually arrives within a few minutes.",
      ),
    ).toBeVisible();
  });

  it.each(["", "   "])(
    "shows unavailable copy for an empty stored body (%j)",
    (body) => {
      renderedBodies([message({ body, contentAvailable: true })]);
      expect(
        screen.getByText(
          englishMessages.Product.Triage.messages.bodyUnavailable,
        ),
      ).toBeVisible();
    },
  );

  it("collapses a flattened attributed reply without hiding the candidate response", () => {
    renderedBodies([
      {
        ...reply,
        body: "No thanks Sent from my phone > On Oct 25, 2026, at 11:17 AM, Alex <alex@example.test> wrote: > Following up.",
      },
    ]);
    expect(screen.getByText("No thanks Sent from my phone")).toBeVisible();
    expect(screen.getByText(/> On Oct 25/u)).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Show quoted text" }));
    expect(screen.getByText(/> On Oct 25/u)).toBeVisible();
  });

  it("uses model text for collapsed history instead of leaking HTML tags", () => {
    renderedBodies([
      message({ body: "<p>Earlier structured step</p>" }),
      message({ body: "<p>Latest structured step</p>", stepPosition: 2 }),
      reply,
    ]);
    const collapsed = screen.getByRole("button", {
      name: /Show the full message from Sarah Chen/,
    });
    expect(collapsed).toHaveTextContent("Earlier structured step");
    expect(collapsed).not.toHaveTextContent("<p>");
    fireEvent.click(collapsed);
    expect(screen.getByText("Earlier structured step")).toBeVisible();
  });
});

describe("historical reply ownership review", () => {
  const oldMessageId = "c0000000-0000-4000-8000-000000000090";
  const firstEnrollmentId = "c0000000-0000-4000-8000-000000000091";
  const secondEnrollmentId = "c0000000-0000-4000-8000-000000000092";
  function historicalView() {
    const view = toTriageThreadView(
      thread(
        {
          triageState: "handled",
          handledAt: generatedAt,
          closeOutcome: "declined",
        },
        {
          messages: [
            {
              ...reply,
              messageId: oldMessageId,
              body: "An earlier ambiguous reply",
            },
            reply,
          ],
        },
      ),
      generatedAt,
    );
    return {
      ...view,
      historicalReviews: {
        status: "ready" as const,
        triageLockVersion: 12,
        replies: [
          {
            replyMessageId: oldMessageId,
            receivedAt: generatedAt,
            senderAddress: "dana@example.test",
            mailboxAddress: "sarah@example.test",
            candidates: [
              {
                enrollmentId: firstEnrollmentId,
                candidacyId: "c0000000-0000-4000-8000-000000000001",
                roleId,
                roleTitle: "Earlier role",
                companyName: "Warp",
                candidateName: "Dana Fox",
                enrolledAt: generatedAt,
              },
              {
                enrollmentId: secondEnrollmentId,
                candidacyId: "c0000000-0000-4000-8000-000000000001",
                roleId,
                roleTitle: "Later role",
                companyName: "Warp",
                candidateName: "Dana Fox",
                enrolledAt: generatedAt,
              },
            ],
          },
        ],
      },
    };
  }
  it("reviews an older message on a handled thread using the exact historical enrollment", async () => {
    unmatchedActions.reviewHistoricalReplyAction.mockResolvedValue({
      status: "reviewed",
      conversationId,
      triageLockVersion: 13,
      decision: "link",
    });
    const view = historicalView();
    renderPane({ status: "ready", view });
    fireEvent.click(
      screen.getByRole("button", {
        name: englishMessages.Product.Triage.historicalReview.open,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Link Dana Fox on Earlier role" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Link this reply to Dana Fox?",
    });
    expect(dialog).toHaveTextContent("Earlier role");
    fireEvent.click(within(dialog).getByRole("button", { name: "Link" }));
    await waitFor(() =>
      expect(unmatchedActions.reviewHistoricalReplyAction).toHaveBeenCalledWith(
        expect.objectContaining({
          replyMessageId: oldMessageId,
          expectedLockVersion: 12,
          decision: { kind: "link", enrollmentId: firstEnrollmentId },
        }),
      ),
    );
    expect(view.thread.latestReplyMessageId).toBe(reply.messageId);
    expect(unmatchedActions.linkUnmatchedReplyAction).not.toHaveBeenCalled();
  });
  it("keeps the link destination available after the source conversation disappears", async () => {
    const targetId = "c0000000-0000-4000-8000-000000000099";
    unmatchedActions.reviewHistoricalReplyAction.mockResolvedValue({
      status: "reviewed",
      conversationId: targetId,
      triageLockVersion: 13,
      decision: "link",
    });
    const rendered = renderPane({ status: "ready", view: historicalView() });
    fireEvent.click(
      screen.getByRole("button", {
        name: englishMessages.Product.Triage.historicalReview.open,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Link Dana Fox on Earlier role" }),
    );
    fireEvent.click(
      within(
        screen.getByRole("dialog", { name: "Link this reply to Dana Fox?" }),
      ).getByRole("button", { name: "Link" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("link", {
          name: englishMessages.Product.Triage.unmatched.link.openThread,
        }),
      ).toHaveAttribute("href", `/triage?thread=${targetId}`),
    );
    rendered.rerender(
      <ThreadPane
        listHref="/triage"
        thread={{ status: "not_found" }}
        threadId={conversationId}
      />,
    );
    expect(
      screen.getByRole("link", {
        name: englishMessages.Product.Triage.unmatched.link.openThread,
      }),
    ).toHaveAttribute("href", `/triage?thread=${targetId}`);
    expect(screen.getByRole("status")).toHaveTextContent("Linked to Dana Fox.");
  });
  it.each(["unavailable", "missing"] as const)(
    "blocks ordinary unmatched actions when the historical review state is %s",
    async (state) => {
      const view = toTriageThreadView(
        thread(
          {
            status: "unmatched",
            classificationState: "not_requested",
            currentLabel: null,
            currentLabelSource: null,
          },
          {
            availability: { ...thread().availability, unmatchedLinking: true },
            candidacyId: null,
            candidate: null,
            personId: null,
          },
        ),
        generatedAt,
      );
      renderPane({
        status: "ready",
        view:
          state === "missing"
            ? view
            : { ...view, historicalReviews: { status: "unavailable" } },
      });
      expect(screen.getByRole("alert")).toHaveTextContent(
        englishMessages.Product.Triage.historicalReview.unavailable,
      );
      expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Not a candidate" }),
      ).not.toBeInTheDocument();
      expect(
        unmatchedActions.searchUnmatchedLinkCandidatesAction,
      ).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByRole("button", {
          name: englishMessages.Product.Triage.actions.reload,
        }),
      );
      expect(refresher.refreshNow).toHaveBeenCalled();
    },
  );
  it("dismisses only the selected older message and retains the note", async () => {
    unmatchedActions.reviewHistoricalReplyAction.mockResolvedValue({
      status: "reviewed",
      conversationId,
      triageLockVersion: 13,
      decision: "dismiss",
    });
    renderPane({ status: "ready", view: historicalView() });
    fireEvent.click(
      screen.getByRole("button", {
        name: englishMessages.Product.Triage.historicalReview.open,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Not a candidate" }));
    const dialog = screen.getByRole("dialog", { name: "Not a candidate" });
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Why (optional)" }),
      { target: { value: " Earlier email reviewed " } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Dismiss" }));
    await waitFor(() =>
      expect(unmatchedActions.reviewHistoricalReplyAction).toHaveBeenCalledWith(
        expect.objectContaining({
          replyMessageId: oldMessageId,
          expectedLockVersion: 12,
          decision: { kind: "dismiss", note: "Earlier email reviewed" },
        }),
      ),
    );
    expect(unmatchedActions.dismissUnmatchedReplyAction).not.toHaveBeenCalled();
  });
  it("reuses the selected-message request key on an uncertain retry", async () => {
    unmatchedActions.reviewHistoricalReplyAction.mockResolvedValue({
      status: "error",
      code: "unavailable",
    });
    renderPane({ status: "ready", view: historicalView() });
    fireEvent.click(
      screen.getByRole("button", {
        name: englishMessages.Product.Triage.historicalReview.open,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Link Dana Fox on Later role" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Link this reply to Dana Fox?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Link" }));
    await within(dialog).findByRole("alert");
    fireEvent.click(within(dialog).getByRole("button", { name: "Link" }));
    await waitFor(() =>
      expect(
        unmatchedActions.reviewHistoricalReplyAction,
      ).toHaveBeenCalledTimes(2),
    );
    expect(unmatchedActions.reviewHistoricalReplyAction.mock.calls[0]).toEqual(
      unmatchedActions.reviewHistoricalReplyAction.mock.calls[1],
    );
  });
});

describe("a LinkedIn thread (PRO-618)", () => {
  function linkedInThread(ownerActive = true): TriageLinkedInThreadView {
    const linkedInMessage = (source: TriageThreadMessage) => ({
      ...source,
      recipientAddress: null,
      senderAddress: null,
      subject: null,
    });
    const base = thread(
      {},
      {
        availability: {
          closingDetails: true,
          replySend: false,
          submission: true,
          unmatchedLinking: false,
        },
        messages: [linkedInMessage(message()), linkedInMessage(reply)],
      },
    );
    return {
      ...base,
      actionRow: null,
      channel: "linkedin",
      ownerActive,
      receivingMailboxAddress: null,
      subject: null,
      submissionInFlight: false,
    };
  }

  function linkedInPanel(
    block: LinkedInReplyBlockReason | null,
    sends: readonly LinkedInReplySendView[] = [],
  ): LinkedInReplyPanel {
    return {
      block,
      latestMessageId: reply.messageId,
      lockVersion: 9,
      originalSenderDisplayName: "Hana Manager",
      sends,
      status: "ready",
    };
  }

  function linkedInReady(
    linkedInReply: LinkedInReplyPanel | null = null,
    ownerActive = true,
  ) {
    const view = linkedInThread(ownerActive);
    return {
      status: "ready" as const,
      view: {
        ...toTriageThreadView(view, generatedAt, {
          linkedInReply,
          replySendEnabled: true,
        }),
        historicalReviews: {
          status: "ready" as const,
          triageLockVersion: view.triageLockVersion,
          replies: [],
        },
      },
    };
  }

  it("names the channel and the conversation without an email subject", () => {
    renderPane(linkedInReady());
    const region = screen.getByRole("region", { name: "Dana Fox" });
    expect(within(region).getByText("LinkedIn")).toBeVisible();
    expect(within(region).queryByText("Email")).toBeNull();
    expect(
      within(region).getByRole("heading", {
        level: 3,
        name: /LinkedIn conversation/u,
      }),
    ).toBeVisible();
    expect(within(region).queryByText("No subject")).toBeNull();
  });

  it("keeps Reply off and opens nothing while the reply state is unknown, and offers Submit", () => {
    renderPane(linkedInReady());
    const reply = within(decisions()).getByRole("button", { name: "Reply" });
    expect(reply).toHaveAttribute("aria-disabled", "true");
    expect(reply).toHaveAccessibleDescription(
      englishMessages.Product.Triage.linkedinReply.blocked.state_unavailable,
    );
    fireEvent.click(reply);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(replyActions.loadReplyDraftStateAction).not.toHaveBeenCalled();
    const submit = within(decisions()).getByRole("button", { name: "Submit" });
    expect(submit).not.toHaveAttribute("aria-disabled", "true");
  });

  it("turns only Submit off when the owner is not live, and replies by the reply state", () => {
    renderPane(linkedInReady(linkedInPanel(null), false));
    const submit = within(decisions()).getByRole("button", { name: "Submit" });
    expect(submit).toHaveAttribute("aria-disabled", "true");
    expect(submit).toHaveAccessibleDescription(
      englishMessages.Product.Triage.actions.reason.owner_inactive,
    );
    for (const name of ["Decline", "Reply", "Not interested"]) {
      expect(
        within(decisions()).getByRole("button", { name }),
      ).not.toHaveAttribute("aria-disabled");
    }
  });

  it.each(["reply_disabled", "authority_unavailable"] as const)(
    "says replies from LinkedIn conversations are not available yet (%s) and never implies a send",
    (block) => {
      renderPane(linkedInReady(linkedInPanel(block)));
      const reply = within(decisions()).getByRole("button", { name: "Reply" });
      expect(reply).toHaveAttribute("aria-disabled", "true");
      expect(reply).toHaveAccessibleDescription(
        englishMessages.Product.Triage.linkedinReply.blocked[block],
      );
      fireEvent.click(reply);
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(
        linkedInReplyActions.sendLinkedInTriageReplyAction,
      ).not.toHaveBeenCalled();
    },
  );

  it("opens the LinkedIn composer, not the email one, when the read allows a reply", () => {
    renderPane(linkedInReady(linkedInPanel(null)));
    fireEvent.click(within(decisions()).getByRole("button", { name: "Reply" }));
    const composer = screen.getByRole("region", {
      name: englishMessages.Product.Triage.linkedinReply.heading,
    });
    expect(
      within(composer).getByRole("textbox", {
        name: englishMessages.Product.Triage.linkedinReply.bodyLabel,
      }),
    ).toHaveFocus();
    expect(screen.queryByRole("textbox", { name: "Your reply" })).toBeNull();
    expect(replyActions.loadReplyDraftStateAction).not.toHaveBeenCalled();
    fireEvent.click(
      within(composer).getByRole("button", {
        name: englishMessages.Product.Triage.linkedinReply.cancel,
      }),
    );
    expect(
      screen.queryByRole("region", {
        name: englishMessages.Product.Triage.linkedinReply.heading,
      }),
    ).toBeNull();
    expect(
      within(decisions()).getByRole("button", { name: "Reply" }),
    ).toHaveFocus();
  });

  it("draws a pending send in the history and keeps Reply off while it is in flight", () => {
    renderPane(
      linkedInReady(
        linkedInPanel("send_in_flight", [
          {
            authorDisplayName: "Ana Member",
            bodyText: "Tuesday works.",
            bubble: "sending",
            createdAt: "2026-09-17T10:30:00.000Z",
            notSentReason: null,
            sendId: "f0000000-0000-4000-8000-000000000001",
            sentMessageId: null,
            settledAt: null,
          },
        ]),
      ),
    );
    expect(
      screen.getByRole("article", {
        name: englishMessages.Product.Triage.linkedinReply.bubble.label.replace(
          "{status}",
          englishMessages.Product.Triage.linkedinReply.bubble.sending,
        ),
      }),
    ).toHaveTextContent("Tuesday works.");
    expect(
      within(decisions()).getByRole("button", { name: "Reply" }),
    ).toHaveAccessibleDescription(
      englishMessages.Product.Triage.linkedinReply.blocked.send_in_flight,
    );
  });

  it("leaves the email thread's channel, subject and Reply exactly as before", () => {
    renderPane(
      ready(
        thread(
          {},
          {
            messages: [message(), reply],
          },
        ),
      ),
    );
    const region = screen.getByRole("region", { name: "Dana Fox" });
    expect(within(region).getByText("Email")).toBeVisible();
    expect(within(region).queryByText("LinkedIn")).toBeNull();
    expect(within(region).queryByText("LinkedIn conversation")).toBeNull();
    expect(
      within(region).getByRole("heading", {
        level: 3,
        name: /Founding sales at Warp/u,
      }),
    ).toBeVisible();
  });
});
