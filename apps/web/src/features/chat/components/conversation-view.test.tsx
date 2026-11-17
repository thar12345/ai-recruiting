import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const state = {
    live: null as unknown,
    notice: null as string | null,
    outgoing: null as unknown,
    pending: false,
  };
  return {
    controller: {
      clearNotice: vi.fn(),
      dismiss: vi.fn(),
      forConversation: vi.fn(() => state),
      send: vi.fn(),
      stop: vi.fn(),
    },
    pollerActive: vi.fn(),
    restore: vi.fn(),
    state,
  };
});
vi.mock("@/features/chat/chat-focus-search-actions", () => ({
  searchChatFocusCompaniesAction: vi.fn(),
}));
vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("@/features/chat/runtime/chat-runtime-provider", () => ({
  useChatRuntime: () => mocks.controller,
}));
vi.mock("@/features/chat/runtime/running-turn-poller", () => ({
  RunningTurnPoller: ({ active }: { active: boolean }) => {
    mocks.pollerActive(active);
    return null;
  },
}));
vi.mock("@/features/chat/sourcing-brief-actions", () => ({
  saveSourcingBriefAnswerAction: vi.fn(),
  saveSourcingBriefCardAnswersAction: vi.fn(),
}));
vi.mock("@/features/chat/role-transcript-actions", () => ({
  submitChatRoleTranscriptAction: vi.fn(),
}));
vi.mock("@/features/chat/proposal-actions", () => ({
  confirmProposedActionAction: vi.fn(),
  dismissProposedActionAction: vi.fn(),
  loadProposedActionAction: vi.fn(),
}));
vi.mock("@/features/chat/pack-decision-actions", () => ({
  approveCandidateFromPackAction: vi.fn(),
  rejectCandidateFromPackAction: vi.fn(),
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: vi.fn(),
  rejectCandidateFromResultsAction: vi.fn(),
}));
vi.mock("@/features/chat/conversation-actions", () => ({
  archiveConversationAction: vi.fn(),
  renameConversationAction: vi.fn(),
  restoreConversationAction: mocks.restore,
  setConversationFocusAction: vi.fn(),
  setConversationVisibilityAction: vi.fn(),
}));

import {
  memberIdentityFixture,
  okCall,
  proposedCall,
  roleTranscriptRequestFixture,
  sourcingSearchProposalFixture,
  sourcingSearchProposalRevisedFixture,
} from "@/features/chat/chat-fixtures";
import { loadProposedActionAction } from "@/features/chat/proposal-actions";
import type { ConversationBlock } from "@/features/chat/conversation-blocks";
import type {
  ConversationTurnView,
  ConversationView as ViewModel,
} from "@/features/chat/conversation-view-model";
import type { LiveTurn } from "@/features/chat/runtime/live-turn";
import { renderWithIntl } from "@/test/render-with-intl";

import { ConversationView } from "./conversation-view";

const chatId = "00000000-0000-4000-8000-000000000201";
const text = (key: string, words: string): ConversationBlock => ({
  key,
  part: { component: { kind: "text", paragraphs: [words] }, type: "display" },
});
const turn = (
  n: number,
  overrides: Partial<ConversationTurnView> = {},
): ConversationTurnView => ({
  blocks: [text(`t${n}`, `Answer ${n}.`)],
  errorCode: null,
  memberText: `Question ${n}`,
  retried: false,
  sequence: n,
  status: "succeeded",
  turnId: `00000000-0000-4000-8000-00000000030${n}`,
  ...overrides,
});
function view(
  overrides: Partial<ViewModel> = {},
  turns = [turn(1)],
): ViewModel {
  const latest = turns.at(-1);
  return {
    archived: false,
    focus: {
      companyId: "c",
      companyName: "Northwind Synthetic",
      roleId: "r",
      roleName: "Staff Engineer",
    },
    hasMore: false,
    id: chatId,
    isOwner: true,
    latestTurn:
      latest === undefined
        ? null
        : { id: latest.turnId, status: latest.status },
    lockVersion: "4",
    title: "Acme search",
    turns,
    visibility: "private",
    ...overrides,
  };
}
const live = (overrides: Partial<LiveTurn> = {}): LiveTurn => ({
  blocks: [text("live", "Streaming words.")],
  conversationId: chatId,
  errorCode: null,
  memberText: "Live question",
  sequence: 2,
  status: "running",
  turnId: "00000000-0000-4000-8000-000000000302",
  ...overrides,
});

function render(
  model: ViewModel,
  options: Parameters<typeof ConversationView>[0]["focusOptions"] = null,
) {
  return renderWithIntl(
    <ConversationView
      focusOptions={options}
      messageMaximumCharacters={8000}
      view={model}
    />,
  );
}

const transcriptCard = (n: number): ConversationBlock => ({
  key: `transcript${n}`,
  part: {
    call: okCall("role_transcript_request", roleTranscriptRequestFixture),
    type: "tool",
  },
});

describe("a transcript card in a chat", () => {
  beforeEach(() => {
    Object.assign(mocks.state, {
      live: null,
      notice: null,
      outgoing: null,
      pending: false,
    });
  });

  const withCard = (overrides: Partial<ViewModel> = {}) =>
    view(overrides, [
      turn(1, { memberText: "First message" }),
      turn(2, {
        blocks: [transcriptCard(2)],
        memberText: "here's the transcript: Manager: hi",
      }),
    ]);

  it("lets the owner of a live chat submit, and offers their last message as the text to start from", () => {
    render(withCard());

    fireEvent.click(
      screen.getByRole("button", { name: "Use the text from your message" }),
    );

    expect(
      screen.getByRole("textbox", { name: "Transcript text" }),
    ).toHaveValue("here's the transcript: Manager: hi");
    expect(mocks.controller.send).not.toHaveBeenCalled();
  });

  it("offers the message of the live turn when it is the newest", () => {
    Object.assign(mocks.state, {
      live: live({
        memberText: "Live words",
        sequence: 3,
        turnId: "00000000-0000-4000-8000-000000000303",
      }),
    });
    render(withCard());

    fireEvent.click(
      screen.getByRole("button", { name: "Use the text from your message" }),
    );

    expect(
      screen.getByRole("textbox", { name: "Transcript text" }),
    ).toHaveValue("Live words");
  });

  it("shows a teammate reading a shared chat the card with no form", () => {
    render(withCard({ isOwner: false }));

    expect(
      screen.getByText(
        /Only the person who started this chat can add a transcript here/u,
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("textbox", { name: "Transcript text" }),
    ).toBeNull();
  });

  it("shows an archived chat's card with no form", () => {
    render(withCard({ archived: true }));

    expect(
      screen.getByText(
        /This chat is archived, so a transcript can't be added here/u,
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("textbox", { name: "Transcript text" }),
    ).toBeNull();
  });
});

describe("ConversationView", () => {
  beforeEach(() => {
    Object.assign(mocks.state, {
      live: null,
      notice: null,
      outgoing: null,
      pending: false,
    });
    mocks.controller.send.mockReset();
    mocks.controller.stop.mockReset();
    mocks.controller.dismiss.mockReset();
    mocks.pollerActive.mockReset();
  });

  it("draws the title, the focus labels and the transcript as a log", () => {
    render(view());
    expect(
      screen.getByRole("heading", { level: 1, name: "Acme search" }),
    ).toBeVisible();
    expect(screen.getByText("Company: Northwind Synthetic")).toBeVisible();
    expect(screen.getByText("Role: Staff Engineer")).toBeVisible();
    const log = screen.getByRole("log", { name: "Conversation" });
    expect(within(log).getByText("Question 1")).toBeVisible();
    expect(within(log).getByText("Answer 1.")).toBeVisible();
    expect(document.title).toBe("Acme search – Provena OS");
  });

  it("names a chat with no title and a focus the read could not name", () => {
    render(
      view({
        focus: {
          companyId: "c",
          companyName: null,
          roleId: "r",
          roleName: null,
        },
        title: null,
      }),
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "New chat" }),
    ).toBeVisible();
    expect(screen.getByText("Company: Company")).toBeVisible();
    expect(screen.getByText("Role: Role")).toBeVisible();
  });

  it("shows no focus labels for a chat with no focus", () => {
    render(
      view({
        focus: {
          companyId: null,
          companyName: null,
          roleId: null,
          roleName: null,
        },
      }),
    );
    expect(screen.queryByText(/^Company:/u)).toBeNull();
  });

  it("sends a message into this chat from the composer", () => {
    render(view());
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Next question" },
    });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(mocks.controller.send).toHaveBeenCalledExactlyOnceWith(
      {
        conversationId: chatId,
        focus: null,
        message: "Next question",
        retryOfTurnId: null,
      },
      { onNotStarted: expect.anything() },
    );
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("gives the words back when the turn does not start, and keeps newer ones", () => {
    render(view());
    const box = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Next question" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const { onNotStarted } = mocks.controller.send.mock.calls[0]![1] as {
      onNotStarted: () => void;
    };
    act(() => onNotStarted());
    expect(box).toHaveValue("Next question");
    fireEvent.change(box, { target: { value: "Newer" } });
    act(() => onNotStarted());
    expect(box).toHaveValue("Newer");
  });

  it("reads this chat's own turn state, and clears its notice when it is left", () => {
    const first = render(view());
    expect(mocks.controller.forConversation).toHaveBeenCalledWith(chatId);
    first.unmount();
    expect(mocks.controller.clearNotice).toHaveBeenCalledWith(chatId);
  });

  describe("a teammate reading a shared chat", () => {
    it("has no composer, no details and no Retry, and says it is read-only", () => {
      render(
        view({ isOwner: false, visibility: "link" }, [
          turn(1),
          turn(2, { status: "interrupted" }),
        ]),
      );
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.queryByRole("button", { name: "Chat details" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
      expect(
        screen.getByText(/A teammate shared this chat with you/u),
      ).toBeVisible();
      expect(screen.getByText("This answer was interrupted.")).toBeVisible();
    });

    it("has no Retry on a failed answer", () => {
      render(
        view({ isOwner: false }, [
          turn(1, { errorCode: "provider_timeout", status: "failed" }),
        ]),
      );
      expect(screen.getByRole("alert")).toHaveTextContent("That took too long");
      expect(screen.queryByRole("button")).toBeNull();
    });
  });

  describe("an archived chat", () => {
    it("offers Restore and no composer to the owner", () => {
      render(view({ archived: true }));
      expect(screen.getByText("This chat is archived.")).toBeVisible();
      expect(screen.getByRole("button", { name: "Restore" })).toBeVisible();
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("says why Restore did not work, in words", async () => {
      mocks.restore.mockResolvedValue({ code: "conflict", status: "error" });
      render(view({ archived: true }));
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Restore" }));
      });
      expect(
        screen.getByText(/This chat changed in the meantime/u),
      ).toBeVisible();
    });

    it("shows a teammate the banner without Restore", () => {
      render(view({ archived: true, isOwner: false }));
      expect(screen.getByText("This chat is archived.")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
    });
  });

  describe("turns that did not finish", () => {
    it("says a stopped answer was stopped", () => {
      render(view({}, [turn(1, { status: "cancelled" })]));
      expect(screen.getByText("You stopped this answer.")).toBeVisible();
    });

    it("offers Retry on the latest interrupted turn, which retries that turn", () => {
      const turns = [turn(1), turn(2, { status: "interrupted" })];
      render(view({}, turns));
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(mocks.controller.send).toHaveBeenCalledExactlyOnceWith({
        conversationId: chatId,
        focus: null,
        message: null,
        retryOfTurnId: turns[1]!.turnId,
      });
    });

    it("offers Retry on a failed turn and not on one a later turn retried", () => {
      const failed = turn(1, {
        errorCode: "provider_timeout",
        retried: true,
        status: "failed",
      });
      render(view({}, [failed, turn(2, { memberText: null })]));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    });

    it("offers Retry only on the latest turn", () => {
      render(view({}, [turn(1, { status: "interrupted" }), turn(2)]));
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    });
  });

  describe("a saved turn still running", () => {
    const running = [turn(1, { blocks: [], status: "running" })];

    it("shows Stop for it, not Send, and stops that turn", () => {
      render(view({}, running));
      expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
      expect(mocks.controller.stop).toHaveBeenCalledExactlyOnceWith(
        chatId,
        running[0]!.turnId,
      );
      expect(screen.getByText("Working")).toBeVisible();
    });

    it("reads the page again until it settles, but not while this tab is streaming it", () => {
      render(view({}, running));
      expect(mocks.pollerActive).toHaveBeenLastCalledWith(true);

      mocks.pollerActive.mockReset();
      mocks.state.live = live({ turnId: running[0]!.turnId });
      render(view({}, running));
      expect(mocks.pollerActive).toHaveBeenLastCalledWith(false);
    });
  });

  describe("a turn this tab is streaming", () => {
    it("draws the words so far after the saved turns, with the words sent", () => {
      mocks.state.live = live();
      render(view());
      const log = screen.getByRole("log");
      expect(within(log).getByText("Live question")).toBeVisible();
      expect(within(log).getByText("Streaming words.")).toBeVisible();
      expect(within(log).getByText("Working")).toBeVisible();
    });

    it("names the step the agent is on instead of drawing a card for it", () => {
      mocks.state.live = live({
        blocks: [
          {
            key: "lookup",
            part: {
              call: {
                kind: "company_lookup_results",
                state: { status: "running" },
                toolCallId: "lookup",
              },
              type: "tool",
            },
          },
        ],
      });
      render(view());
      const log = screen.getByRole("log");
      expect(within(log).getByText("Looking up companies")).toBeVisible();
      expect(within(log).queryByText("Working")).toBeNull();
    });

    it("stops the live turn from the composer", () => {
      mocks.state.live = live();
      render(view());
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
      expect(mocks.controller.stop).toHaveBeenCalledExactlyOnceWith(
        chatId,
        live().turnId,
      );
    });

    it("lays the live turn over its saved twin while that still runs", () => {
      const savedRunning = turn(2, {
        blocks: [],
        memberText: "Saved question",
        status: "running",
        turnId: live().turnId,
      });
      mocks.state.live = live({ memberText: null });
      render(view({}, [turn(1), savedRunning]));
      expect(screen.getByText("Streaming words.")).toBeVisible();
      expect(screen.getByText("Saved question")).toBeVisible();
      expect(screen.getAllByText(/Question|Saved question/u)).toHaveLength(2);
    });

    it("hands over to the saved turn once it settles, and lets the live view go", () => {
      const saved = turn(2, {
        blocks: [text("s", "Saved answer.")],
        turnId: live().turnId,
      });
      mocks.state.live = live({ status: "succeeded" });
      render(view({}, [turn(1), saved]));
      expect(screen.getByText("Saved answer.")).toBeVisible();
      expect(screen.queryByText("Streaming words.")).toBeNull();
      expect(mocks.controller.dismiss).toHaveBeenCalledExactlyOnceWith(
        live().turnId,
      );
    });

    it("draws a live failure with its notice", () => {
      mocks.state.live = live({
        errorCode: "provider_rate_limited",
        status: "failed",
      });
      render(view());
      expect(screen.getByRole("alert")).toHaveTextContent(
        "The model is busy right now",
      );
    });
  });

  it("shows the words just sent before the stream answers", () => {
    mocks.state.pending = true;
    mocks.state.outgoing = {
      conversationId: chatId,
      message: "On its way",
    };
    render(view());
    expect(screen.getByText("On its way")).toBeVisible();
    expect(screen.getByText("Sending")).toBeVisible();
    expect(screen.getByRole("button", { name: "Starting" })).toBeDisabled();
  });

  it("tells the Member when older items than the page holds exist", () => {
    render(view({ hasMore: true }));
    expect(
      screen.getByText(
        "Showing the newest 200 items. Earlier ones aren't shown.",
      ),
    ).toBeVisible();
  });

  it("keeps the agent's own step under What I checked, one click away", () => {
    const block: ConversationBlock = {
      key: "tool",
      part: {
        call: {
          kind: "member_identity",
          state: { data: memberIdentityFixture, replayed: false, status: "ok" },
          toolCallId: "call",
        },
        type: "tool",
      },
    };
    render(view({}, [turn(1, { blocks: [block] })]));
    expect(screen.queryByText("Signed in as Synthetic Owner")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "What I checked (1)" }));
    expect(screen.getByText("Signed in as Synthetic Owner")).toBeVisible();
  });

  describe("search proposals", () => {
    const proposalBlock = (
      key: string,
      data: typeof sourcingSearchProposalFixture,
    ): ConversationBlock => ({
      key,
      part: {
        call: proposedCall("sourcing_search_proposal", data, data.proposalId),
        type: "tool",
      },
    });
    const pendingProposal = {
      proposal: {
        canConfirm: true,
        excludedItemKeys: [],
        items: [],
        lockVersion: "0",
        outcomeCode: null,
        payloadSha256: "a".repeat(64),
        remainingMs: 600_000,
        result: null,
        status: "pending",
      },
      status: "loaded",
    } as const;
    const twoProposals = [
      turn(1, {
        blocks: [proposalBlock("first", sourcingSearchProposalFixture)],
      }),
      turn(2, {
        blocks: [proposalBlock("second", sourcingSearchProposalRevisedFixture)],
      }),
    ];

    beforeEach(() => {
      vi.mocked(loadProposedActionAction).mockResolvedValue(pendingProposal);
    });

    it("shows an earlier proposal as replaced once a newer one for the Role arrives, and what changed in the newer one", async () => {
      render(view({}, twoProposals));

      // The replaced proposal is one line until the Member opens it.
      expect(
        await screen.findAllByRole("group", { name: "Is this who you want?" }),
      ).toHaveLength(1);
      expect(screen.getByText("Replaced by a newer search")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Show it" }));
      const cards = await screen.findAllByRole("group", {
        name: "Is this who you want?",
      });
      expect(cards).toHaveLength(2);
      const [older, newer] = cards as [HTMLElement, HTMLElement];
      expect(
        await within(older).findByText("Replaced by a newer proposal"),
      ).toBeVisible();
      expect(within(older).queryByRole("button")).toBeNull();
      expect(
        await within(newer).findByRole("button", { name: "Approve" }),
      ).toBeVisible();
      expect(within(newer).getByText("Waiting for approval")).toBeVisible();
      expect(
        within(newer).getByText("Highlighted", { exact: false }),
      ).toBeVisible();
      expect(
        within(newer).getAllByText(/\(changed in this version:/u).length,
      ).toBeGreaterThan(0);
    });

    it("does not replace a proposal that stands alone", async () => {
      render(
        view({}, [
          turn(1, {
            blocks: [proposalBlock("only", sourcingSearchProposalFixture)],
          }),
        ]),
      );

      const card = await screen.findByRole("group", {
        name: "Is this who you want?",
      });
      expect(
        await within(card).findByRole("button", { name: "Approve" }),
      ).toBeVisible();
      expect(
        within(card).queryByText("Replaced by a newer proposal"),
      ).toBeNull();
      expect(
        within(card).queryByText(/\(changed in this version:/u),
      ).toBeNull();
    });

    it("replaces a proposal when the newer one is the live turn's", async () => {
      Object.assign(mocks.state, {
        live: live({
          blocks: [proposalBlock("live", sourcingSearchProposalRevisedFixture)],
          sequence: 2,
        }),
      });
      render(
        view({}, [
          turn(1, {
            blocks: [proposalBlock("first", sourcingSearchProposalFixture)],
          }),
        ]),
      );

      fireEvent.click(await screen.findByRole("button", { name: "Show it" }));
      const [older] = await screen.findAllByRole("group", {
        name: "Is this who you want?",
      });
      expect(
        await within(older!).findByText("Replaced by a newer proposal"),
      ).toBeVisible();
    });

    it("sends the Member's request for changes into this chat as their message", async () => {
      render(view({}, twoProposals));

      const [newer] = await screen.findAllByRole("group", {
        name: "Is this who you want?",
      });
      fireEvent.click(
        await within(newer!).findByRole("button", { name: "Request changes" }),
      );
      const field = within(newer!).getByRole("textbox", {
        name: "What should change?",
      });
      expect(field).toHaveAttribute("maxlength", "8000");
      fireEvent.change(field, { target: { value: "Drop the Go requirement" } });
      fireEvent.keyDown(field, { key: "Enter" });

      expect(mocks.controller.send).toHaveBeenCalledExactlyOnceWith(
        {
          conversationId: chatId,
          focus: null,
          message: "Drop the Go requirement",
          retryOfTurnId: null,
        },
        { onNotStarted: expect.anything() },
      );
    });
  });

  describe("chat details", () => {
    it("opens the side panel from the keyboard-reachable button and returns focus to it", async () => {
      render(view());
      const button = screen.getByRole("button", { name: "Chat details" });
      button.focus();
      fireEvent.click(button);
      const panel = await screen.findByRole("dialog", { name: "Chat details" });
      expect(
        within(panel).getByRole("heading", { name: "Focus" }),
      ).toBeVisible();
      expect(
        within(panel).getByRole("heading", { name: "Name" }),
      ).toBeVisible();
      expect(
        within(panel).getByRole("heading", { name: "Sharing" }),
      ).toBeVisible();
      expect(
        within(panel).getByRole("heading", { name: "Archive" }),
      ).toBeVisible();
      expect(
        within(panel).getByRole("textbox", { name: "Chat name" }),
      ).toHaveValue("Acme search");
      expect(
        within(panel).getByRole("button", { name: "Archive chat" }),
      ).toBeVisible();
      expect(
        within(panel).getByText(
          /couldn't be loaded, so the focus can't be changed/u,
        ),
      ).toBeVisible();
    });

    it("offers Restore chat for an archived chat", async () => {
      render(view({ archived: true }));
      fireEvent.click(screen.getByRole("button", { name: "Chat details" }));
      const panel = await screen.findByRole("dialog", { name: "Chat details" });
      expect(
        within(panel).getByRole("button", { name: "Restore chat" }),
      ).toBeVisible();
    });

    it("shows a Copy link button only for a shared chat", async () => {
      render(view({ visibility: "link" }));
      fireEvent.click(screen.getByRole("button", { name: "Chat details" }));
      const panel = await screen.findByRole("dialog", { name: "Chat details" });
      expect(
        within(panel).getByRole("button", { name: "Copy link" }),
      ).toBeVisible();
      expect(
        within(panel).getByRole("radio", { name: "Teammates with the link" }),
      ).toBeChecked();
    });
  });
});
