import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SourcingThreadActionState } from "@/features/roles/sourcing-action-state";
import type {
  SourcingThreadView,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { soleThreadView } from "@/test/sourcing-thread-view";

const mocks = vi.hoisted(() => ({
  archive: vi.fn(),
  create: vi.fn(),
  pollHold: vi.fn<(pending: boolean) => void>(),
  refresh: vi.fn(),
  rename: vi.fn(),
  restore: vi.fn(),
  search: "",
}));

vi.mock("@/features/roles/sourcing-actions", () => ({
  archiveSourcingChatThreadAction: (
    previous: SourcingThreadActionState,
    formData: FormData,
  ) => mocks.archive(previous, formData),
  createSourcingChatThreadAction: (
    previous: SourcingThreadActionState,
    formData: FormData,
  ) => mocks.create(previous, formData),
  renameSourcingChatThreadAction: (
    previous: SourcingThreadActionState,
    formData: FormData,
  ) => mocks.rename(previous, formData),
  restoreSourcingChatThreadAction: (
    previous: SourcingThreadActionState,
    formData: FormData,
  ) => mocks.restore(previous, formData),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("next/link", () => import("@/test/next-link-stub"));

vi.mock("./sourcing-status-poller", () => ({
  useSourcingPollHold: (pending: boolean) => mocks.pollHold(pending),
}));

import { SourcingChatSelector } from "./sourcing-chat-selector";

const roleId = "11111111-1111-4111-8111-111111111111";
const chatA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const chatB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const chatC = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const chatD = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function thread(
  id: string,
  threadNumber: number,
  overrides: Partial<SourcingThreadView> = {},
): SourcingThreadView {
  return Object.freeze({
    approved: false,
    archivedAt: null,
    archivedByName: null,
    hasActiveTurn: false,
    id,
    lastActivityAt: "2026-10-02T00:00:00.000Z",
    lockVersion: String(threadNumber),
    threadNumber,
    title: null,
    ...overrides,
  });
}

function view(
  threads: readonly SourcingThreadView[],
  overrides: Partial<SourcingWorkspaceView> = {},
): SourcingWorkspaceView {
  const viewed = overrides.threadId ?? threads[0]?.id ?? null;
  return Object.freeze({
    ...soleThreadView,
    analysis: "none" as const,
    analyzeBlockedReason: null,
    approval: Object.freeze({ kind: "unavailable" as const }),
    approveBlockedReason: null,
    brainApproved: true,
    checklistDefinitions: Object.freeze([]),
    checklistRequirements: Object.freeze([]),
    currentVersionId: null,
    filterGroups: Object.freeze([]),
    hasActiveTurn: false,
    hasStrategy: false,
    isChecklist: false,
    latestEstimate: null,
    latestRun: null,
    lockVersion: null,
    ranking: Object.freeze([]),
    roleId,
    runActive: false,
    runBlockedReason: null,
    sort: "stable" as const,
    turns: Object.freeze([]),
    undoBlockedReason: null,
    versionMeta: null,
    threadId: viewed,
    threads: Object.freeze(threads),
    ...overrides,
  });
}

function renderSelector(
  workspace: SourcingWorkspaceView,
  roleArchived = false,
) {
  return renderWithIntl(
    <SourcingChatSelector roleArchived={roleArchived} view={workspace} />,
  );
}

async function openChatMenu(triggerName: string) {
  fireEvent.click(screen.getByRole("button", { name: triggerName }));
  return screen.findAllByRole("menuitem");
}

const twoChats = [
  thread(chatA, 1, { title: "Fintech SDRs" }),
  thread(chatB, 2),
];

describe("SourcingChatSelector", () => {
  beforeEach(() => {
    mocks.search = "";
    mocks.archive.mockReset().mockResolvedValue({ status: "idle" });
    mocks.create.mockReset().mockResolvedValue({ status: "idle" });
    mocks.pollHold.mockReset();
    mocks.refresh.mockReset();
    mocks.rename.mockReset().mockResolvedValue({ status: "idle" });
    mocks.restore.mockReset().mockResolvedValue({ status: "idle" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("names the viewed chat on its trigger and lists each open chat as a link, marking the viewed one", async () => {
    renderSelector(view(twoChats, { threadId: chatB }));

    const items = await openChatMenu("Chat: New chat");

    expect(screen.getByRole("region", { name: "Chats" })).toContainElement(
      screen.getByRole("menu"),
    );
    expect(items.map((item) => item.textContent)).toEqual([
      "Fintech SDRs",
      "New chat",
    ]);
    expect(items[0]).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?thread=${chatA}`,
    );
    expect(items[0]).not.toHaveAttribute("aria-current");
    expect(items[1]).toHaveAttribute("aria-current", "page");
  });

  it("keeps the Role-wide review cursor across chats and drops per-run state", async () => {
    mocks.search = `thread=${chatA}&run=r1&resultsPage=3&reviewRunsBefore=4`;
    renderSelector(view(twoChats));

    const items = await openChatMenu("Chat: Fintech SDRs");

    expect(items[1]).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?thread=${chatB}&reviewRunsBefore=4`,
    );
  });

  it("gives a chat with work in flight an accessible state beside its full title", async () => {
    renderSelector(
      view([
        thread(chatA, 1, { hasActiveTurn: true, title: "Fintech SDRs" }),
        thread(chatB, 2, { title: "NYC sellers" }),
      ]),
    );

    const items = await openChatMenu("Chat: Fintech SDRs, answering a message");

    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual([
      "Fintech SDRs, answering a message",
      null,
    ]);
    expect(
      screen.getByRole("menuitem", {
        name: "Fintech SDRs, answering a message",
      }),
    ).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "NYC sellers" })).toBeVisible();
  });

  describe("opening another chat", () => {
    const opening = (title: string) =>
      englishMessages.Product.Common.opening.replace("{target}", title);

    it("names the chosen chat on the trigger at once, with a spinner and a status, until the server's chat matches", async () => {
      const { rerender } = renderSelector(view(twoChats));
      expect(screen.getByRole("status")).toBeEmptyDOMElement();

      await openChatMenu("Chat: Fintech SDRs");
      fireEvent.click(screen.getByRole("menuitem", { name: "New chat" }));

      const trigger = screen.getByRole("button", {
        name: "Chat: New chat (opening)",
      });
      expect(trigger).toHaveTextContent("New chat");
      expect(trigger.querySelector(".animate-spin")).not.toBeNull();
      expect(screen.getByRole("status")).toHaveTextContent(opening("New chat"));

      rerender(
        <SourcingChatSelector
          roleArchived={false}
          view={view(twoChats, { threadId: chatB })}
        />,
      );

      expect(screen.getByRole("status")).toBeEmptyDOMElement();
      const settled = screen.getByRole("button", { name: "Chat: New chat" });
      expect(settled.querySelector(".animate-spin")).toBeNull();
    });

    it("names an archived chat that was chosen, with its badge", async () => {
      renderSelector(
        view([
          thread(chatA, 1, { title: "Fintech SDRs" }),
          thread(chatB, 2, {
            archivedAt: "2026-10-03T00:00:00.000Z",
            title: "Old chat",
          }),
        ]),
      );

      await openChatMenu("Chat: Fintech SDRs");
      fireEvent.click(screen.getByRole("menuitem", { name: /Old chat/u }));

      expect(
        screen.getByRole("button", { name: "Chat: Old chat (opening)" }),
      ).toHaveTextContent(
        englishMessages.Product.Role.sourcing.threads.archivedBadge,
      );
    });

    it("drops the chosen chat when the URL moves on under the same chat", async () => {
      const { rerender } = renderSelector(view(twoChats));
      await openChatMenu("Chat: Fintech SDRs");
      fireEvent.click(screen.getByRole("menuitem", { name: "New chat" }));
      expect(screen.getByRole("status")).not.toBeEmptyDOMElement();

      mocks.search = "thread=elsewhere";
      rerender(
        <SourcingChatSelector roleArchived={false} view={view(twoChats)} />,
      );

      expect(screen.getByRole("status")).toBeEmptyDOMElement();
      expect(
        screen.getByRole("button", { name: "Chat: Fintech SDRs" }),
      ).toBeVisible();
    });
  });

  it("marks the chat that owns the Role's search", async () => {
    const owningB = {
      activeRun: {
        ownedByViewedThread: false,
        runId: "r1",
        runNumber: 3,
        status: "running" as const,
        strategyId: chatB,
        threadNumber: 2,
        threadTitle: null,
      },
      runActive: true,
    };
    const { unmount } = renderSelector(view(twoChats, owningB));

    await openChatMenu("Chat: Fintech SDRs");
    expect(
      screen.getByRole("menuitem", { name: "New chat, search running" }),
    ).toBeVisible();
    unmount();

    renderSelector(view(twoChats, { ...owningB, threadId: chatB }));
    expect(
      screen.getByRole("button", { name: "Chat: New chat, search running" }),
    ).toBeVisible();
  });

  it("opens a blank chat with a fresh key and no other field", async () => {
    renderSelector(view(twoChats));

    fireEvent.click(screen.getByRole("button", { name: "New chat" }));

    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
    const form = mocks.create.mock.calls[0]![1] as FormData;
    expect(form.get("roleId")).toBe(roleId);
    expect(form.get("idempotencyKey")).toMatch(/^[0-9a-f-]{36}$/u);
    expect([...form.keys()].sort()).toEqual(["idempotencyKey", "roleId"]);
  });

  it("disables New chat with its reason at the open-chat limit", () => {
    renderSelector(view(twoChats, { threadsBlockedReason: "limit_reached" }));

    const button = screen.getByRole("button", { name: "New chat" });
    expect(button).toBeDisabled();
    const reason = screen.getByText(
      "You can keep 10 chats open. Close one to start another.",
    );
    expect(button).toHaveAttribute("aria-describedby", reason.id);
  });

  it("disables New chat and every chat command on an archived Role, and still opens the chat menu", async () => {
    renderSelector(view(twoChats), true);

    expect(screen.getByRole("button", { name: "New chat" })).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Options for Fintech SDRs" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Rename" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByRole("menuitem", { name: "Close chat" }),
    ).toHaveAttribute("aria-disabled", "true");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(await openChatMenu("Chat: Fintech SDRs")).toHaveLength(2);
  });

  it("reports a refused New chat", async () => {
    mocks.create.mockResolvedValue({ code: "thread-limit", status: "error" });
    renderSelector(view(twoChats));

    fireEvent.click(screen.getByRole("button", { name: "New chat" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You already have the maximum number of chats open. Close one first.",
    );
  });

  describe("rename", () => {
    async function startRename(title: string) {
      fireEvent.click(
        screen.getByRole("button", { name: `Options for ${title}` }),
      );
      fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
      return screen.findByRole("textbox", { name: "Chat name" });
    }

    it("edits the title in place of the trigger and posts the lock it read", async () => {
      mocks.rename.mockResolvedValue({ status: "success" });
      renderSelector(view(twoChats));

      const input = await startRename("Fintech SDRs");
      expect(input).toHaveValue("Fintech SDRs");
      expect(input).toHaveFocus();
      expect(screen.queryByRole("button", { name: /^Chat:/u })).toBeNull();
      fireEvent.change(input, { target: { value: "Enterprise AEs" } });
      fireEvent.submit(input.closest("form")!);

      await waitFor(() => expect(mocks.rename).toHaveBeenCalledOnce());
      const form = mocks.rename.mock.calls[0]![1] as FormData;
      expect(Object.fromEntries(form.entries())).toEqual({
        lockVersion: "1",
        roleId,
        threadId: chatA,
        title: "Enterprise AEs",
      });
      await waitFor(() =>
        expect(screen.queryByRole("textbox", { name: "Chat name" })).toBeNull(),
      );
      expect(
        screen.getByRole("button", { name: "Options for Fintech SDRs" }),
      ).toHaveFocus();
    });

    it("starts an untitled chat from an empty field", async () => {
      renderSelector(view(twoChats, { threadId: chatB }));
      const input = await startRename("New chat");
      expect(input).toHaveValue("");
    });

    it("cancels on Escape without saving and returns focus to the options button", async () => {
      renderSelector(view(twoChats));

      const input = await startRename("Fintech SDRs");
      fireEvent.change(input, { target: { value: "Something else" } });
      fireEvent.keyDown(input, { key: "Escape" });

      expect(screen.queryByRole("textbox", { name: "Chat name" })).toBeNull();
      expect(mocks.rename).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: "Chat: Fintech SDRs" }),
      ).toBeVisible();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Options for Fintech SDRs" }),
        ).toHaveFocus(),
      );
    });

    it("cancels from its own button and returns focus to the options button", async () => {
      renderSelector(view(twoChats));
      await startRename("Fintech SDRs");

      fireEvent.click(screen.getByRole("button", { name: "Cancel rename" }));

      expect(screen.queryByRole("textbox", { name: "Chat name" })).toBeNull();
      expect(mocks.rename).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Options for Fintech SDRs" }),
        ).toHaveFocus(),
      );
    });

    it("keeps the field open and says why when the name or lock is refused", async () => {
      mocks.rename.mockResolvedValue({ code: "conflict", status: "error" });
      renderSelector(view(twoChats));

      const input = await startRename("Fintech SDRs");
      fireEvent.submit(input.closest("form")!);

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Someone else changed this chat first. The chat list is up to date.",
      );
      expect(screen.getByRole("textbox", { name: "Chat name" })).toBeVisible();
    });
  });

  describe("close", () => {
    async function startClose(title: string) {
      fireEvent.click(
        screen.getByRole("button", { name: `Options for ${title}` }),
      );
      fireEvent.click(
        await screen.findByRole("menuitem", { name: "Close chat" }),
      );
      return screen.findByRole("dialog");
    }

    it("confirms in a dialog that says it archives and can be restored, and Keep open returns focus to the options button", async () => {
      renderSelector(view(twoChats));

      const dialog = await startClose("Fintech SDRs");

      expect(dialog).toHaveAccessibleName("Close “Fintech SDRs”?");
      expect(dialog).toHaveTextContent(
        "Closing archives this chat. Its messages, strategy and results are kept, and you can restore it from Archived chats.",
      );
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Keep open" }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(mocks.archive).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Options for Fintech SDRs" }),
        ).toHaveFocus(),
      );
    });

    it("closing the viewed chat lands on the next chat", async () => {
      renderSelector(
        view([...twoChats, thread(chatC, 3, { title: "NYC sellers" })], {
          threadId: chatB,
        }),
      );

      const dialog = await startClose("New chat");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Close chat" }),
      );

      await waitFor(() => expect(mocks.archive).toHaveBeenCalledOnce());
      const form = mocks.archive.mock.calls[0]![1] as FormData;
      expect(Object.fromEntries(form.entries())).toEqual({
        landOnThreadId: chatC,
        roleId,
        threadId: chatB,
      });
    });

    it("closing the last chat in the list lands on the one before it", async () => {
      renderSelector(view(twoChats, { threadId: chatB }));

      const dialog = await startClose("New chat");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Close chat" }),
      );

      await waitFor(() => expect(mocks.archive).toHaveBeenCalledOnce());
      expect(
        (mocks.archive.mock.calls[0]![1] as FormData).get("landOnThreadId"),
      ).toBe(chatA);
    });

    it("offers Rename and Close chat only for the viewed chat", async () => {
      renderSelector(view(twoChats, { threadId: chatA }));

      expect(
        screen
          .getAllByRole("button", { name: /^Options for/u })
          .map((button) => button.getAttribute("aria-label")),
      ).toEqual(["Options for Fintech SDRs"]);

      const dialog = await startClose("Fintech SDRs");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Close chat" }),
      );

      await waitFor(() => expect(mocks.archive).toHaveBeenCalledOnce());
      const form = mocks.archive.mock.calls[0]![1] as FormData;
      expect(form.get("threadId")).toBe(chatA);
      expect(form.get("landOnThreadId")).toBe(chatB);
    });

    it("closing the only chat lands on the bare tab", async () => {
      renderSelector(view([thread(chatA, 1, { title: "Fintech SDRs" })]));

      const dialog = await startClose("Fintech SDRs");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Close chat" }),
      );

      await waitFor(() => expect(mocks.archive).toHaveBeenCalledOnce());
      expect(
        (mocks.archive.mock.calls[0]![1] as FormData).get("landOnThreadId"),
      ).toBe("");
    });

    it.each([
      [
        "turn-in-flight",
        "The agent is still answering in this chat. Close it once the answer arrives.",
      ],
      [
        "run-active",
        "A search is running in this chat. Close it once the search finishes.",
      ],
    ] as const)(
      "keeps the dialog open and says why on %s",
      async (code, copy) => {
        mocks.archive.mockResolvedValue({ code, status: "error" });
        renderSelector(view(twoChats));

        const dialog = await startClose("Fintech SDRs");
        fireEvent.click(
          within(dialog).getByRole("button", { name: "Close chat" }),
        );

        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          copy,
        );
        expect(screen.getByRole("dialog")).toBeVisible();
      },
    );
  });

  describe("archived chats", () => {
    const archivedAt = "2026-10-05T12:00:00.000Z";
    const withArchived = [
      thread(chatA, 1, { title: "Fintech SDRs" }),
      thread(chatC, 3, { archivedAt, title: "Old idea" }),
      thread(chatD, 4, { archivedAt: "2026-10-06T12:00:00.000Z" }),
    ];

    it("lists them in a group named Archived chats, newest closure first, each opening the chat read-only", async () => {
      renderSelector(view(withArchived));

      await openChatMenu("Chat: Fintech SDRs");

      const group = screen.getByRole("group", { name: "Archived chats" });
      const items = within(group).getAllByRole("menuitem");
      expect(items.map((item) => item.textContent)).toEqual([
        expect.stringContaining("New chat"),
        expect.stringContaining("Old idea"),
      ]);
      expect(items[1]).toHaveAttribute(
        "href",
        `/roles/${roleId}/sourcing?thread=${chatC}`,
      );
      expect(items[1]).toHaveTextContent("Closed");
      expect(within(group).queryByText("Fintech SDRs")).toBeNull();
    });

    it("has no archived group when nothing is archived", async () => {
      renderSelector(view(twoChats));

      await openChatMenu("Chat: Fintech SDRs");

      expect(
        screen.queryByRole("group", { name: "Archived chats" }),
      ).toBeNull();
    });

    it("shows the viewed archived chat on the trigger with an Archived badge, a banner and Restore, and no options", async () => {
      renderSelector(
        view(withArchived, { threadArchived: true, threadId: chatC }),
      );

      const trigger = screen.getByRole("button", { name: "Chat: Old idea" });
      expect(trigger).toHaveTextContent("Old idea");
      expect(trigger).toHaveTextContent("Archived");
      expect(
        screen.getByText(
          "“Old idea” is archived and read-only. Restore it to keep working in it.",
        ),
      ).toBeVisible();
      expect(
        screen.queryByRole("button", { name: /^Options for/u }),
      ).toBeNull();

      const items = await openChatMenu("Chat: Old idea");
      const current = items.filter((item) => item.hasAttribute("aria-current"));
      expect(current).toHaveLength(1);
      expect(current[0]).toHaveTextContent("Old idea");
    });

    it("restores the viewed archived chat", async () => {
      renderSelector(
        view(withArchived, { threadArchived: true, threadId: chatC }),
      );

      fireEvent.click(screen.getByRole("button", { name: "Restore chat" }));

      await waitFor(() => expect(mocks.restore).toHaveBeenCalledOnce());
      const form = mocks.restore.mock.calls[0]![1] as FormData;
      expect(Object.fromEntries(form.entries())).toEqual({
        roleId,
        threadId: chatC,
      });
    });

    it("reports a refused restore and disables it on an archived Role", async () => {
      mocks.restore.mockResolvedValue({
        code: "thread-limit",
        status: "error",
      });
      const { unmount } = renderSelector(
        view(withArchived, { threadArchived: true, threadId: chatC }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Restore chat" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "You already have the maximum number of chats open.",
      );
      unmount();

      renderSelector(
        view(withArchived, { threadArchived: true, threadId: chatC }),
        true,
      );
      expect(
        screen.getByRole("button", { name: "Restore chat" }),
      ).toBeDisabled();
    });

    it("still offers the archived chats for a Role whose chats are all archived", async () => {
      renderSelector(
        view([thread(chatC, 3, { archivedAt, title: "Old idea" })], {
          threadId: null,
        }),
      );

      await openChatMenu("Chat: New chat");

      const group = screen.getByRole("group", { name: "Archived chats" });
      expect(within(group).getByRole("menuitem")).toHaveTextContent("Old idea");
      expect(screen.getByRole("button", { name: "New chat" })).toBeEnabled();
    });
  });

  it("shows a dismissible notice when the URL named a chat that is not the Role's", () => {
    renderSelector(view(twoChats, { threadNotFound: true }));

    expect(
      screen.getByText(
        "That chat wasn't found, so the most recent chat is shown.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/That chat wasn't found/u)).toBeNull();
  });

  it("offers only New chat for a Role with no chat yet", () => {
    renderSelector(view([], { threadId: null }));

    expect(screen.queryByRole("button", { name: /^Chat:/u })).toBeNull();
    expect(screen.getByRole("button", { name: "New chat" })).toBeEnabled();
  });

  describe("the status poller", () => {
    it("is held while a new chat is being opened, and only then", async () => {
      let settle: (state: SourcingThreadActionState) => void = () => {};
      mocks.create.mockImplementationOnce(
        () =>
          new Promise<SourcingThreadActionState>((resolve) => {
            settle = resolve;
          }),
      );
      renderSelector(view(twoChats));
      expect(mocks.pollHold).not.toHaveBeenCalledWith(true);

      fireEvent.click(screen.getByRole("button", { name: "New chat" }));
      await waitFor(() => expect(mocks.pollHold).toHaveBeenCalledWith(true));

      mocks.pollHold.mockClear();
      await act(async () => settle({ status: "idle" }));
      await waitFor(() => expect(mocks.pollHold).toHaveBeenCalled());
      expect(mocks.pollHold).not.toHaveBeenCalledWith(true);
    });

    it("is not polled for by the selector itself", async () => {
      vi.useFakeTimers();
      renderSelector(
        view([
          thread(chatA, 1, { title: "Fintech SDRs" }),
          thread(chatB, 2, { hasActiveTurn: true }),
        ]),
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_100);
      });

      expect(mocks.refresh).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
