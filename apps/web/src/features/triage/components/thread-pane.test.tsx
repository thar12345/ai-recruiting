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
  overrides: Partial<TriageThreadView> = {},
): TriageThreadView {
  const threadFacts = facts(factOverrides);
  return {
    acknowledgement: { handoffState: null, outcome: null, refused: false },
    actionRow: {
      latestReplySendRefusalCode: null,
      latestReplySendState: null,
      mailboxUsable: null,
      providerConnected: null,
      replySendEnabled: null,
      submissionInFlight: null,
    },
    availability: {
      closingDetails: false,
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
    personId: "c0000000-0000-4000-8000-000000000005",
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
  return { status: "ready", view: toTriageThreadView(view, at) };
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
    expect(screen.getByText("That thread is not available.")).toBeVisible();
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
    expect(
      within(region).getByRole("link", { name: "Warp, Sr SDR" }),
    ).toHaveAttribute("href", `/roles/${roleId}/candidates`);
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
