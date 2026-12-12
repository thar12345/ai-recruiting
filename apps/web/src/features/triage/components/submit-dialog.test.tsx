import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type {
  TriageThreadMessage,
  TriageEmailThreadView,
} from "@provena/application";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  loadSubmitCardPreviewAction: vi.fn(),
  loadSubmitNoteDraftStateAction: vi.fn(),
  requestSubmitNoteDraftAction: vi.fn(),
  submitFromTriageAction: vi.fn(),
}));
vi.mock("@/features/triage/triage-submit-actions", () => actions);

import { renderWithIntl } from "@/test/render-with-intl";
import englishMessages from "../../../../messages/en.json";

import type {
  LoadSubmitNoteDraftStateActionState,
  SubmitCardPreview,
  SubmitNoteDraftView,
  SubmitNoteIncluded,
} from "../triage-action-state";
import { toTriageThreadView } from "../view-model";
import type { TriageDecisionDialogProps } from "./decision-dialog-props";
import { SubmitDialog, submitNoteDraftPollIntervalMs } from "./submit-dialog";

const conversationId = "c0000000-0000-4000-8000-000000000003";
const draftA = Object.freeze({
  draftId: "d0000000-0000-4000-8000-00000000000a",
  sources: ["profile", "reply"] as const,
  text: "Dana ran outbound at Plaid for three years and wants a founding seat.",
});
const draftB = Object.freeze({
  draftId: "d0000000-0000-4000-8000-00000000000b",
  sources: ["profile", "reply"] as const,
  text: "Dana built Plaid's outbound motion and asked to talk next week.",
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

function thread(triageLockVersion = 4): TriageEmailThreadView {
  const reply = message({
    body: "Sounds good. Reach me on dana@example.test or call after five.",
    direction: "inbound",
    isReply: true,
    recipientAddress: "sarah@example.test",
    senderAddress: "dana@example.test",
    senderDisplayName: "Dana Fox",
    senderKind: "candidate",
  });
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
      submissionInFlight: false,
    },
    availability: {
      closingDetails: true,
      replySend: false,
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
      currentLabelSource: "ai",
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
      source: "ai",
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
    roleId: "c0000000-0000-4000-8000-000000000006",
    roleTitle: "Sr SDR",
    sequence: { heldRoles: [], stoppedAt: null },
    status: "open",
    subject: "Founding sales at Warp",
    triageLockVersion,
    triageState: "open",
  };
}

const included: SubmitNoteIncluded = Object.freeze({
  clientReviewEnabled: false,
  linkedinUrl: "https://linkedin.com/in/danafox",
  profileSnapshotAvailable: true,
  transcriptMessageCount: 2,
});

function loaded(
  draft: SubmitNoteDraftView,
  overrides: Partial<SubmitNoteIncluded> = {},
): LoadSubmitNoteDraftStateActionState {
  return {
    draft,
    included: { ...included, ...overrides },
    status: "loaded",
  };
}

const previewCard: SubmitCardPreview = Object.freeze({
  candidateName: "Dana Fox",
  cplFirstName: "Sam",
  headline: "SDR II at Plaid",
  linkedinUrl: "https://linkedin.com/in/danafox",
  presentation: Object.freeze({
    employerLogoUrl: "https://plaid.example.test/favicon.ico",
    employerName: "Plaid",
    photoUrl: "https://media.example.test/dana.jpg",
  }),
  roleTitle: "Sr SDR",
});

const cardCopy = englishMessages.Product.Triage.submit.card;

const previewImageChecks = Object.freeze({
  logo: "accepted",
  photo: "accepted",
} as const);

const previewTranscript = Object.freeze({
  formatterVersion: 2,
  lines: [
    {
      at: "2026-09-02T09:00:00.000Z",
      author: "Sarah Chen",
      body: "Hi Dana, I'm building out the founding team.",
      direction: "outbound",
    },
  ],
} as const);

const props = {
  onConflict: vi.fn(),
  onOpenChange: vi.fn(),
  onReload: vi.fn(),
  onSettled: vi.fn(),
};

function renderDialog(open = true) {
  const element = (isOpen: boolean, triageLockVersion: number) => (
    <SubmitDialog
      {...(props satisfies Omit<
        TriageDecisionDialogProps,
        "model" | "open" | "returnFocusRef"
      >)}
      model={toTriageThreadView(
        thread(triageLockVersion),
        "2026-09-17T10:00:00.000Z",
      )}
      open={isOpen}
      returnFocusRef={{ current: null }}
    />
  );
  const view = renderWithIntl(element(open, 4));
  return {
    ...view,
    setLockVersion: (triageLockVersion: number) =>
      view.rerender(element(true, triageLockVersion)),
    setOpen: (isOpen: boolean) => view.rerender(element(isOpen, 4)),
  };
}

async function openDialog() {
  const view = renderDialog();
  const dialog = await screen.findByRole("dialog", {
    name: "Submit Dana Fox to Warp",
  });
  return { ...view, dialog };
}

function note(dialog: HTMLElement) {
  return within(dialog).getByRole("textbox", { name: "Submit note" });
}

function submitButton(dialog: HTMLElement) {
  return within(dialog).getByRole("button", { name: "Submit" });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  actions.loadSubmitCardPreviewAction.mockResolvedValue({
    card: previewCard,
    imageChecks: previewImageChecks,
    status: "loaded",
    transcript: previewTranscript,
  });
});

async function cardPreview(dialog: HTMLElement) {
  return within(dialog).findByRole("region", { name: cardCopy.title });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("drafting the note (TS39, TS40, flows S1–S2)", () => {
  it("previews the Slack card from the real composer and updates it as the Member edits", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({
        draft: {
          ...draftA,
          text: "## Relevant experience\n- Built *outbound* at Example Labs.",
        },
        kind: "idle",
      }),
    );
    const { dialog } = await openDialog();
    const preview = await cardPreview(dialog);
    expect(actions.loadSubmitCardPreviewAction).toHaveBeenCalledWith(
      conversationId,
    );
    await waitFor(() =>
      expect(
        within(preview).getByText("Relevant experience", {
          selector: "strong",
        }),
      ).toBeVisible(),
    );
    const outbound = within(preview).getByText("outbound", {
      selector: "strong",
    });
    expect(outbound.closest("p")).toHaveTextContent(
      "Relevant experience • Built outbound at Example Labs.",
    );
    expect(
      within(preview).getByText("Sr SDR · submitted by Sam at Provena"),
    ).toBeVisible();
    expect(
      within(preview).getByText("Dana Fox", { selector: "strong" }),
    ).toBeVisible();
    expect(
      within(preview).getByText("SDR II at Plaid", { exact: false }),
    ).toBeVisible();
    expect(
      within(preview).getByRole("img", { name: "Photo of Dana Fox" }),
    ).toHaveAttribute("src", previewCard.presentation.photoUrl);
    expect(
      within(preview).getByRole("img", { name: "Plaid logo" }),
    ).toHaveAttribute("src", previewCard.presentation.employerLogoUrl);
    expect(
      within(preview).getByRole("link", { name: "LinkedIn" }),
    ).toHaveAttribute("href", "https://linkedin.com/in/danafox");
    expect(
      within(preview).getByRole("button", { name: "Approve intro" }),
    ).toBeDisabled();
    expect(
      within(preview).getByRole("button", { name: "Pass" }),
    ).toBeDisabled();

    fireEvent.change(note(dialog), {
      target: { value: "## Candidate interest\n- Available next week." },
    });
    expect(
      within(preview).getByText("Candidate interest", { selector: "strong" }),
    ).toBeVisible();
    expect(within(preview).queryByText("Relevant experience")).toBeNull();
  });

  it("draws candidate text as inert text, never as markup", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({
        draft: {
          ...draftA,
          text: '<img src=x onerror="alert(1)"> & <https://evil.example|click>',
        },
        kind: "idle",
      }),
    );
    const { dialog } = await openDialog();
    const preview = await cardPreview(dialog);
    await waitFor(() =>
      expect(
        within(preview).getByText(
          '<img src=x onerror="alert(1)"> & <https://evil.example|click>',
        ),
      ).toBeVisible(),
    );
    expect(within(preview).queryByRole("link", { name: "click" })).toBeNull();
    expect(within(preview).getAllByRole("img")).toHaveLength(2);
  });

  it("removes the logo for this card, can undo it, and submits the choice", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftA, kind: "idle" }),
    );
    actions.submitFromTriageAction.mockResolvedValue({
      status: "submitted",
      triageLockVersion: 5,
    });
    const { dialog } = await openDialog();
    const preview = await cardPreview(dialog);
    await waitFor(() => expect(note(dialog)).toHaveValue(draftA.text));
    fireEvent.click(
      within(preview).getByRole("button", { name: cardCopy.removeLogo }),
    );
    expect(
      within(preview).queryByRole("img", { name: "Plaid logo" }),
    ).toBeNull();
    expect(within(preview).getByText("Plaid")).toBeVisible();
    expect(
      within(preview).getByText(
        "Logo removed from this card only. It will show Plaid without a logo.",
      ),
    ).toBeVisible();

    fireEvent.click(
      within(preview).getByRole("button", { name: cardCopy.keepLogo }),
    );
    expect(
      within(preview).getByRole("img", { name: "Plaid logo" }),
    ).toBeVisible();
    fireEvent.click(
      within(preview).getByRole("button", { name: cardCopy.removeLogo }),
    );

    fireEvent.click(submitButton(dialog));
    await waitFor(() =>
      expect(actions.submitFromTriageAction).toHaveBeenCalledWith(
        expect.objectContaining({ removeEmployerLogo: true }),
      ),
    );
  });

  it("offers no logo control when the card has no logo", async () => {
    actions.loadSubmitCardPreviewAction.mockResolvedValue({
      imageChecks: { ...previewImageChecks, logo: null },
      transcript: previewTranscript,
      card: {
        ...previewCard,
        presentation: { ...previewCard.presentation, employerLogoUrl: null },
      },
      status: "loaded",
    });
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftA, kind: "idle" }),
    );
    const { dialog } = await openDialog();
    const preview = await cardPreview(dialog);
    await waitFor(() =>
      expect(within(preview).getByText("Plaid")).toBeVisible(),
    );
    expect(
      within(preview).queryByRole("button", { name: cardCopy.removeLogo }),
    ).toBeNull();
  });

  it("previews the card Slack gets when the logo does not load, and recovers it by removing the logo", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftA, kind: "idle" }),
    );
    actions.submitFromTriageAction.mockResolvedValue({
      status: "submitted",
      triageLockVersion: 5,
    });
    const { dialog } = await openDialog();
    const preview = await cardPreview(dialog);
    fireEvent.error(within(preview).getByRole("img", { name: "Plaid logo" }));
    expect(
      within(preview).queryByRole("img", { name: "Photo of Dana Fox" }),
    ).toBeNull();
    expect(within(preview).getByRole("status")).toHaveTextContent(
      cardCopy.imagesDropped,
    );
    fireEvent.click(
      within(preview).getByRole("button", { name: cardCopy.removeLogo }),
    );
    expect(
      within(preview).getByRole("img", { name: "Photo of Dana Fox" }),
    ).toBeVisible();
    expect(within(preview).queryByText(cardCopy.imagesDropped)).toBeNull();
  });

  it("shows loading, then a retryable failure, without blocking the note", async () => {
    let answer: (value: unknown) => void = () => undefined;
    actions.loadSubmitCardPreviewAction.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftA, kind: "idle" }),
    );
    const { dialog } = await openDialog();
    const preview = await cardPreview(dialog);
    expect(preview).toHaveAttribute("aria-busy", "true");
    expect(within(preview).getByText(cardCopy.loading)).toBeInTheDocument();
    await act(async () => answer({ code: "unavailable", status: "error" }));
    expect(await within(dialog).findByText(cardCopy.failed)).toBeVisible();
    await waitFor(() => expect(submitButton(dialog)).toBeEnabled());

    fireEvent.click(
      within(dialog).getByRole("button", { name: cardCopy.tryAgain }),
    );
    await waitFor(() =>
      expect(
        within(dialog).getByRole("img", { name: "Photo of Dana Fox" }),
      ).toBeVisible(),
    );
  });

  it("settles as stale when the preview finds the thread gone", async () => {
    actions.loadSubmitCardPreviewAction.mockResolvedValue({
      code: "not_found",
      status: "error",
    });
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftA, kind: "idle" }),
    );
    await openDialog();
    await waitFor(() => expect(props.onSettled).toHaveBeenCalledWith("stale"));
  });

  it("asks for a first draft, waits with Submit off, then fills the grounded note", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValueOnce(
      loaded({ draft: null, kind: "idle" }),
    );
    actions.requestSubmitNoteDraftAction.mockResolvedValue({
      status: "drafting",
    });
    const { dialog } = await openDialog();
    expect(dialog).toHaveAccessibleDescription(
      "A short candidate summary for the hiring manager, organized with headings and bullet points. The full email thread and Dana's LinkedIn go with it. Dana's email address is held back until the client approves the intro.",
    );

    await waitFor(() =>
      expect(actions.requestSubmitNoteDraftAction).toHaveBeenCalledWith({
        complaint: null,
        conversationId,
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        previousDraftId: null,
      }),
    );
    expect(note(dialog)).toHaveAttribute("readonly");
    expect(note(dialog)).toHaveAttribute(
      "placeholder",
      "Drafting from Dana's profile and reply…",
    );
    expect(submitButton(dialog)).toBeDisabled();
    expect(submitButton(dialog)).toHaveAccessibleDescription(
      "Submit turns on when the note is ready.",
    );

    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftA, kind: "idle" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(submitNoteDraftPollIntervalMs));
    await waitFor(() => expect(note(dialog)).toHaveValue(draftA.text));
    expect(note(dialog)).not.toHaveAttribute("readonly");
    expect(within(dialog).getByText("Grounded in:")).toBeVisible();
    expect(within(dialog).getByText("profile")).toBeVisible();
    expect(within(dialog).getByText("reply")).toBeVisible();
    expect(submitButton(dialog)).toBeEnabled();
    expect(submitButton(dialog)).toHaveAccessibleDescription(
      "This is recorded now, and delivered to the client's Slack once that connection is set up.",
    );

    // Nothing is live any more, so the read is not polled again.
    const reads = actions.loadSubmitNoteDraftStateAction.mock.calls.length;
    await act(() =>
      vi.advanceTimersByTimeAsync(submitNoteDraftPollIntervalMs * 3),
    );
    expect(actions.loadSubmitNoteDraftStateAction).toHaveBeenCalledTimes(reads);
  });

  it("stops polling when the dialog closes", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: null, kind: "drafting" }),
    );
    const { setOpen } = await openDialog();
    await waitFor(() =>
      expect(actions.loadSubmitNoteDraftStateAction).toHaveBeenCalledOnce(),
    );
    await act(() => vi.advanceTimersByTimeAsync(submitNoteDraftPollIntervalMs));
    expect(actions.loadSubmitNoteDraftStateAction).toHaveBeenCalledTimes(2);
    expect(actions.requestSubmitNoteDraftAction).not.toHaveBeenCalled();

    setOpen(false);
    await act(() =>
      vi.advanceTimersByTimeAsync(submitNoteDraftPollIntervalMs * 3),
    );
    expect(actions.loadSubmitNoteDraftStateAction).toHaveBeenCalledTimes(2);
  });

  it("decision 1: with no stored profile it asks for nothing and the note is typed by hand", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded(
        { draft: null, kind: "idle" },
        { profileSnapshotAvailable: false },
      ),
    );
    actions.submitFromTriageAction.mockResolvedValue({
      status: "submitted",
      triageLockVersion: 5,
    });
    const { dialog } = await openDialog();
    expect(
      await within(dialog).findByText(
        "Could not draft the note: there is no stored profile to ground it in. Write it yourself.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).queryByRole("button", { name: "Try again" }),
    ).toBeNull();
    expect(actions.requestSubmitNoteDraftAction).not.toHaveBeenCalled();
    expect(note(dialog)).not.toHaveAttribute("readonly");
    expect(submitButton(dialog)).toBeDisabled();

    fireEvent.change(note(dialog), {
      target: { value: "  Dana runs outbound at Plaid.  " },
    });
    fireEvent.click(submitButton(dialog));
    await waitFor(() =>
      expect(actions.submitFromTriageAction).toHaveBeenCalledWith({
        conversationId,
        expectedLockVersion: 4,
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        noteText: "  Dana runs outbound at Plaid.  ",
        removeEmployerLogo: false,
        sourceDraftId: null,
      }),
    );
    await waitFor(() => expect(props.onSettled).toHaveBeenCalledWith("done"));
  });

  it.each([
    [
      "grounding",
      { draft: null, kind: "failed", reason: "grounding_refused" },
      "Could not draft the note: the draft made a claim the profile and reply do not support.",
    ],
    [
      "a timeout",
      { draft: null, kind: "failed", reason: "timed_out" },
      "Could not draft the note: it timed out. Write it yourself or try again.",
    ],
  ] as const)(
    "TS42 names a %s failure and Try again asks for a new draft",
    async (_, draft, sentence) => {
      actions.loadSubmitNoteDraftStateAction.mockResolvedValue(loaded(draft));
      actions.requestSubmitNoteDraftAction.mockResolvedValue({
        status: "drafting",
      });
      const { dialog } = await openDialog();
      expect(await within(dialog).findByText(sentence)).toBeVisible();
      expect(
        within(dialog).queryByRole("button", { name: /Regenerate/u }),
      ).toBeNull();
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Try again" }),
      );
      await waitFor(() =>
        expect(actions.requestSubmitNoteDraftAction).toHaveBeenCalledWith(
          expect.objectContaining({ complaint: null, previousDraftId: null }),
        ),
      );
      await waitFor(() =>
        expect(within(dialog).queryByText(sentence)).toBeNull(),
      );
    },
  );

  it("names a note that could not finish without repeating itself", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: null, kind: "idle" }),
    );
    actions.requestSubmitNoteDraftAction.mockResolvedValue({
      reason: "could_not_finish",
      status: "failed",
    });
    const { dialog } = await openDialog();
    expect(
      await within(dialog).findByText(
        "Could not draft the note. Write it yourself or try again.",
      ),
    ).toBeVisible();
    expect(note(dialog)).not.toHaveAttribute("readonly");
  });

  it("says the assistant is not configured when the note prompt is off", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: null, kind: "idle" }),
    );
    actions.requestSubmitNoteDraftAction.mockResolvedValue({
      reason: "not_configured",
      status: "failed",
    });
    const { dialog } = await openDialog();
    expect(
      await within(dialog).findByText(
        "Could not draft the note: the assistant is not configured. Write it yourself or try again.",
      ),
    ).toBeVisible();
    expect(note(dialog)).not.toHaveAttribute("readonly");
  });
});

describe("regenerate and write it myself (TS41, flows S4–S5)", () => {
  it("records what was wrong and replaces an unedited draft", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValueOnce(
      loaded({ draft: draftA, kind: "idle" }),
    );
    actions.requestSubmitNoteDraftAction.mockResolvedValue({
      status: "drafting",
    });
    const { dialog } = await openDialog();
    await waitFor(() => expect(note(dialog)).toHaveValue(draftA.text));

    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    const complaints = within(dialog).getByRole("group", {
      name: "What was wrong",
    });
    for (const label of [
      "Inaccurate",
      "Too generic",
      "Wrong emphasis",
      "Misses what they said",
      "Too long",
    ]) {
      expect(
        within(complaints).getByRole("checkbox", { name: label }),
      ).toBeVisible();
    }
    const confirm = within(dialog).getByRole("button", { name: "Regenerate" });
    fireEvent.change(
      within(dialog).getByRole("textbox", {
        name: "What you want instead (optional)",
      }),
      { target: { value: "Lead with quota" } },
    );
    expect(confirm).toBeDisabled();
    fireEvent.click(
      within(complaints).getByRole("checkbox", { name: "Too generic" }),
    );
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(actions.requestSubmitNoteDraftAction).toHaveBeenCalledWith({
        complaint: {
          chips: ["too_generic"],
          text: "",
          wanted: "Lead with quota",
        },
        conversationId,
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        previousDraftId: draftA.draftId,
      }),
    );
    await waitFor(() =>
      expect(
        within(dialog).queryByRole("group", { name: "What was wrong" }),
      ).toBeNull(),
    );
    expect(note(dialog)).toHaveValue("");
    expect(note(dialog)).toHaveAttribute("aria-busy", "true");
    expect(note(dialog)).toHaveAttribute(
      "placeholder",
      "Drafting from Dana's profile and reply…",
    );
    expect(note(dialog)).toHaveAttribute("readonly");
    expect(
      within(await cardPreview(dialog)).getByText(cardCopy.noteEmpty),
    ).toBeVisible();
    expect(submitButton(dialog)).toBeDisabled();

    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftB, kind: "idle" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(submitNoteDraftPollIntervalMs));
    await waitFor(() => expect(note(dialog)).toHaveValue(draftB.text));
  });

  it("never replaces a hand-edited note and hides the grounded line", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValueOnce(
      loaded({ draft: draftA, kind: "idle" }),
    );
    actions.requestSubmitNoteDraftAction.mockResolvedValue({
      status: "drafting",
    });
    actions.submitFromTriageAction.mockResolvedValue({
      status: "submitted",
      triageLockVersion: 5,
    });
    const { dialog } = await openDialog();
    await waitFor(() => expect(note(dialog)).toHaveValue(draftA.text));
    const edited = `${draftA.text} Available from October.`;
    fireEvent.change(note(dialog), { target: { value: edited } });
    expect(within(dialog).queryByText("Grounded in:")).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Anything else" }),
      { target: { value: "Too flat" } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    await waitFor(() =>
      expect(actions.requestSubmitNoteDraftAction).toHaveBeenCalledOnce(),
    );
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftB, kind: "idle" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(submitNoteDraftPollIntervalMs));
    await waitFor(() =>
      expect(actions.loadSubmitNoteDraftStateAction).toHaveBeenCalledTimes(2),
    );
    expect(note(dialog)).toHaveValue(edited);

    // A newer draft superseded the one the note started from: no lineage.
    fireEvent.click(submitButton(dialog));
    await waitFor(() =>
      expect(actions.submitFromTriageAction).toHaveBeenCalledWith(
        expect.objectContaining({
          noteText: edited,
          sourceDraftId: null,
        }),
      ),
    );
  });

  it("drops the superseded draft when a newer one completes over an edited note", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValueOnce(
      loaded({ draft: draftA, kind: "idle" }),
    );
    actions.requestSubmitNoteDraftAction.mockResolvedValue({
      status: "drafting",
    });
    actions.submitFromTriageAction.mockResolvedValue({
      status: "submitted",
      triageLockVersion: 5,
    });
    const { dialog } = await openDialog();
    await waitFor(() => expect(note(dialog)).toHaveValue(draftA.text));

    // Regenerate from the unedited draft, then edit while the job runs.
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Too long" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    await waitFor(() =>
      expect(actions.requestSubmitNoteDraftAction).toHaveBeenCalledOnce(),
    );
    const edited = "Dana, in my own words.";
    fireEvent.change(note(dialog), { target: { value: edited } });

    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftB, kind: "idle" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(submitNoteDraftPollIntervalMs));
    await waitFor(() =>
      expect(actions.loadSubmitNoteDraftStateAction).toHaveBeenCalledTimes(2),
    );
    await waitFor(() => expect(submitButton(dialog)).toBeEnabled());
    expect(note(dialog)).toHaveValue(edited);

    fireEvent.click(submitButton(dialog));
    await waitFor(() =>
      expect(actions.submitFromTriageAction).toHaveBeenCalledWith(
        expect.objectContaining({ noteText: edited, sourceDraftId: null }),
      ),
    );
  });

  it("keeps the newer draft as lineage when the edited note equals it", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValueOnce(
      loaded({ draft: draftA, kind: "idle" }),
    );
    actions.requestSubmitNoteDraftAction.mockResolvedValue({
      status: "drafting",
    });
    actions.submitFromTriageAction.mockResolvedValue({
      status: "submitted",
      triageLockVersion: 5,
    });
    const { dialog } = await openDialog();
    await waitFor(() => expect(note(dialog)).toHaveValue(draftA.text));
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Too long" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    await waitFor(() =>
      expect(actions.requestSubmitNoteDraftAction).toHaveBeenCalledOnce(),
    );
    fireEvent.change(note(dialog), { target: { value: draftB.text } });
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftB, kind: "idle" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(submitNoteDraftPollIntervalMs));
    await waitFor(() =>
      expect(within(dialog).getByText("Grounded in:")).toBeVisible(),
    );
    fireEvent.click(submitButton(dialog));
    await waitFor(() =>
      expect(actions.submitFromTriageAction).toHaveBeenCalledWith(
        expect.objectContaining({ sourceDraftId: draftB.draftId }),
      ),
    );
  });

  it("moves focus into the panel and back out of it, never to the page", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValueOnce(
      loaded({ draft: draftA, kind: "idle" }),
    );
    actions.requestSubmitNoteDraftAction.mockResolvedValue({
      status: "drafting",
    });
    const { dialog } = await openDialog();
    await waitFor(() => expect(note(dialog)).toHaveValue(draftA.text));

    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    await waitFor(() =>
      expect(
        within(dialog).getByRole("checkbox", { name: "Inaccurate" }),
      ).toHaveFocus(),
    );
    // The panel's Cancel comes before the footer's.
    const [panelCancel] = within(dialog).getAllByRole("button", {
      name: "Cancel",
    });
    fireEvent.click(panelCancel!);
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Regenerate" }),
      ).toHaveFocus(),
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Too long" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    await waitFor(() => expect(note(dialog)).toHaveFocus());
    expect(document.body).not.toHaveFocus();
  });

  it("Try again returns focus to the note", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: null, kind: "failed", reason: "timed_out" }),
    );
    actions.requestSubmitNoteDraftAction.mockResolvedValue({
      status: "drafting",
    });
    const { dialog } = await openDialog();
    const tryAgain = await within(dialog).findByRole("button", {
      name: "Try again",
    });
    tryAgain.focus();
    fireEvent.click(tryAgain);
    await waitFor(() =>
      expect(
        within(dialog).queryByRole("button", { name: "Try again" }),
      ).toBeNull(),
    );
    await waitFor(() => expect(note(dialog)).toHaveFocus());
  });

  it("settles nothing when a read answers after the dialog closed", async () => {
    let answer!: (state: unknown) => void;
    actions.loadSubmitNoteDraftStateAction.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { setOpen } = renderDialog();
    await waitFor(() =>
      expect(actions.loadSubmitNoteDraftStateAction).toHaveBeenCalledOnce(),
    );
    setOpen(false);
    await act(async () => {
      answer({ status: "stale" });
      await Promise.resolve();
    });
    expect(props.onSettled).not.toHaveBeenCalled();
    expect(actions.requestSubmitNoteDraftAction).not.toHaveBeenCalled();
  });

  it("Write it myself empties the note, focuses it and submits without a draft", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftA, kind: "idle" }),
    );
    actions.submitFromTriageAction.mockResolvedValue({
      status: "submitted",
      triageLockVersion: 5,
    });
    const { dialog } = await openDialog();
    await waitFor(() => expect(note(dialog)).toHaveValue(draftA.text));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Write it myself" }),
    );
    expect(note(dialog)).toHaveValue("");
    expect(note(dialog)).toHaveFocus();
    expect(within(dialog).queryByText("Grounded in:")).toBeNull();
    expect(submitButton(dialog)).toBeDisabled();

    fireEvent.change(note(dialog), { target: { value: "My own words." } });
    fireEvent.click(submitButton(dialog));
    await waitFor(() =>
      expect(actions.submitFromTriageAction).toHaveBeenCalledWith(
        expect.objectContaining({
          noteText: "My own words.",
          sourceDraftId: null,
        }),
      ),
    );
  });
});

describe("what goes with it and the press (flows S3, S7–S10)", () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  async function readyDialog() {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded({ draft: draftA, kind: "idle" }),
    );
    const view = await openDialog();
    await waitFor(() => expect(note(view.dialog)).toHaveValue(draftA.text));
    return view;
  }

  it("lists the thread with the candidate's address held back, the LinkedIn and review off", async () => {
    const { dialog } = await readyDialog();
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Included with this submission",
      }),
    );
    expect(
      await within(dialog).findByText("LinkedIn · linkedin.com/in/danafox"),
    ).toBeVisible();
    expect(
      within(dialog).getByText(
        "Client review is off for this Role: this will be introduced without a client decision.",
      ),
    ).toBeVisible();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Email thread · 2 messages" }),
    );
    const struck = await within(dialog).findAllByText("dana@example.test");
    expect(struck.length).toBeGreaterThan(0);
    for (const address of struck) expect(address.tagName).toBe("S");
    expect(
      within(dialog).getAllByText(
        "email address held back until intro approval",
      ).length,
    ).toBe(struck.length);
    // The Role's own mailbox is not a contact detail and stays readable.
    const mailbox = within(dialog).getAllByText("sarah@example.test");
    expect(mailbox.length).toBeGreaterThan(0);
    for (const address of mailbox) expect(address.tagName).not.toBe("S");
  });

  it("says No LinkedIn on file and leaves out the review line when review is on", async () => {
    actions.loadSubmitNoteDraftStateAction.mockResolvedValue(
      loaded(
        { draft: draftA, kind: "idle" },
        { clientReviewEnabled: true, linkedinUrl: null },
      ),
    );
    const { dialog } = await openDialog();
    await waitFor(() => expect(note(dialog)).toHaveValue(draftA.text));
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Included with this submission",
      }),
    );
    expect(
      await within(dialog).findByText("No LinkedIn on file"),
    ).toBeVisible();
    expect(within(dialog).queryByText(/Client review is off/u)).toBeNull();
  });

  it("flow S7: holds the dialog while Submitting…, then settles", async () => {
    const answer = deferred<unknown>();
    actions.submitFromTriageAction.mockReturnValue(answer.promise);
    const { dialog } = await readyDialog();
    fireEvent.click(submitButton(dialog));
    expect(
      await within(dialog).findByRole("button", { name: "Submitting…" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    expect(actions.submitFromTriageAction).toHaveBeenCalledWith({
      conversationId,
      expectedLockVersion: 4,
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      noteText: draftA.text,
      removeEmployerLogo: false,
      sourceDraftId: draftA.draftId,
    });
    await act(async () => {
      answer.resolve({ status: "submitted", triageLockVersion: 5 });
      await answer.promise;
    });
    await waitFor(() => expect(props.onSettled).toHaveBeenCalledWith("done"));
  });

  it("flow S8: a conflict keeps the note, names the Member and reloads", async () => {
    actions.submitFromTriageAction.mockResolvedValue({
      lastActorDisplayName: "Omar",
      status: "conflict",
      triageLockVersion: 5,
    });
    const { dialog, setLockVersion } = await readyDialog();
    fireEvent.click(submitButton(dialog));
    expect(
      await within(dialog).findByText(
        "Omar changed this thread since you opened it. Reload to continue.",
      ),
    ).toBeVisible();
    expect(props.onConflict).toHaveBeenCalledWith({
      changedByDisplayName: "Omar",
    });
    expect(note(dialog)).toHaveValue(draftA.text);
    expect(submitButton(dialog)).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reload" }));
    expect(props.onReload).toHaveBeenCalled();
    expect(
      within(dialog).queryByText(/changed this thread since you opened it/u),
    ).toBeNull();
    // Still the refused version: pressing again would only conflict again.
    expect(submitButton(dialog)).toBeDisabled();

    setLockVersion(5);
    const reloaded = screen.getByRole("dialog", {
      name: "Submit Dana Fox to Warp",
    });
    expect(submitButton(reloaded)).toBeEnabled();
    expect(note(reloaded)).toHaveValue(draftA.text);
  });

  it("flow S10: says a submission is already with the client", async () => {
    actions.submitFromTriageAction.mockResolvedValue({
      code: "submission_in_flight",
      status: "error",
    });
    const { dialog } = await readyDialog();
    fireEvent.click(submitButton(dialog));
    expect(
      await within(dialog).findByText(
        "Submit is off: a submission is already with the client.",
      ),
    ).toBeVisible();
    expect(props.onSettled).not.toHaveBeenCalled();
  });

  it("names a client Pass refusal and keeps the submission note", async () => {
    actions.submitFromTriageAction.mockResolvedValue({
      code: "client_passed_for_role",
      status: "error",
    });
    const { dialog } = await readyDialog();
    fireEvent.click(submitButton(dialog));
    expect(
      await within(dialog).findByText("Warp passed on Dana for this Role."),
    ).toBeVisible();
    expect(note(dialog)).toHaveValue(draftA.text);
    expect(props.onSettled).not.toHaveBeenCalled();
  });

  it("keeps the note and drops a spent draft before submitting again", async () => {
    actions.submitFromTriageAction
      .mockResolvedValueOnce({ code: "draft_not_usable", status: "error" })
      .mockResolvedValueOnce({ status: "submitted", triageLockVersion: 5 });
    const { dialog } = await readyDialog();
    fireEvent.click(submitButton(dialog));
    expect(
      await within(dialog).findByText(
        "That draft can no longer be used. Your note is kept.",
      ),
    ).toBeVisible();
    expect(note(dialog)).toHaveValue(draftA.text);
    fireEvent.click(submitButton(dialog));
    await waitFor(() =>
      expect(actions.submitFromTriageAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ sourceDraftId: null }),
      ),
    );
    const [first, second] = actions.submitFromTriageAction.mock.calls;
    expect(second?.[0].idempotencyKey).not.toBe(first?.[0].idempotencyKey);
  });

  it("keeps the key while retrying an unavailable submission", async () => {
    actions.submitFromTriageAction.mockResolvedValue({
      code: "unavailable",
      status: "error",
    });
    const { dialog } = await readyDialog();
    fireEvent.click(submitButton(dialog));
    expect(
      await within(dialog).findByText("That did not save. Try again."),
    ).toBeVisible();
    fireEvent.click(submitButton(dialog));
    await waitFor(() =>
      expect(actions.submitFromTriageAction).toHaveBeenCalledTimes(2),
    );
    const [first, second] = actions.submitFromTriageAction.mock.calls;
    expect(second?.[0].idempotencyKey).toBe(first?.[0].idempotencyKey);
  });

  it("settles as stale when the thread moved", async () => {
    actions.submitFromTriageAction.mockResolvedValue({ status: "stale" });
    const { dialog } = await readyDialog();
    fireEvent.click(submitButton(dialog));
    await waitFor(() => expect(props.onSettled).toHaveBeenCalledWith("stale"));
  });
});
