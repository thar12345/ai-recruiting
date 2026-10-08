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
import { renderWithIntl } from "@/test/render-with-intl";
import { soleThreadView } from "@/test/sourcing-thread-view";

const mocks = vi.hoisted(() => ({
  archive: vi.fn(),
  create: vi.fn(),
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

import { SourcingThreads } from "./sourcing-threads";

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

function renderStrip(workspace: SourcingWorkspaceView, roleArchived = false) {
  return renderWithIntl(
    <SourcingThreads roleArchived={roleArchived} view={workspace} />,
  );
}

const twoChats = [
  thread(chatA, 1, { title: "Fintech SDRs" }),
  thread(chatB, 2),
];

describe("SourcingThreads", () => {
  beforeEach(() => {
    mocks.search = "";
    mocks.archive.mockReset().mockResolvedValue({ status: "idle" });
    mocks.create.mockReset().mockResolvedValue({ status: "idle" });
    mocks.refresh.mockReset();
    mocks.rename.mockReset().mockResolvedValue({ status: "idle" });
    mocks.restore.mockReset().mockResolvedValue({ status: "idle" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists each open chat as a link, marks the viewed one and names an untitled chat", () => {
    renderStrip(view(twoChats, { threadId: chatB }));

    const nav = screen.getByRole("navigation", { name: "Chats" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Fintech SDRs",
      "New chat",
    ]);
    expect(links[0]).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?thread=${chatA}`,
    );
    expect(links[0]).not.toHaveAttribute("aria-current");
    expect(links[1]).toHaveAttribute("aria-current", "page");
  });

  it("keeps the Role-wide review cursor across tabs and drops per-run state", () => {
    mocks.search = `thread=${chatA}&run=r1&resultsPage=3&reviewRunsBefore=4`;
    renderStrip(view(twoChats));

    expect(screen.getByRole("link", { name: "New chat" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?thread=${chatB}&reviewRunsBefore=4`,
    );
  });

  it("gives a chat with work in flight an accessible state beside its full title", () => {
    renderStrip(
      view([
        thread(chatA, 1, { hasActiveTurn: true, title: "Fintech SDRs" }),
        thread(chatB, 2, { title: "NYC sellers" }),
      ]),
    );

    expect(
      screen.getByRole("link", {
        name: "Fintech SDRs, answering a message",
      }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "NYC sellers" })).toBeVisible();
  });

  it("marks the chat that owns the Role's search", () => {
    renderStrip(
      view(twoChats, {
        activeRun: {
          ownedByViewedThread: false,
          runId: "r1",
          runNumber: 3,
          status: "running",
          strategyId: chatB,
          threadNumber: 2,
          threadTitle: null,
        },
        runActive: true,
      }),
    );

    expect(
      screen.getByRole("link", { name: "New chat, search running" }),
    ).toBeVisible();
  });

  it("opens a blank chat with a fresh key and no other field", async () => {
    renderStrip(view(twoChats));

    fireEvent.click(screen.getByRole("button", { name: "New chat" }));

    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
    const form = mocks.create.mock.calls[0]![1] as FormData;
    expect(form.get("roleId")).toBe(roleId);
    expect(form.get("idempotencyKey")).toMatch(/^[0-9a-f-]{36}$/u);
    expect([...form.keys()].sort()).toEqual(["idempotencyKey", "roleId"]);
  });

  it("disables New chat with its reason at the open-chat limit", () => {
    renderStrip(view(twoChats, { threadsBlockedReason: "limit_reached" }));

    const button = screen.getByRole("button", { name: "New chat" });
    expect(button).toBeDisabled();
    const reason = screen.getByText(
      "You can keep 10 chats open. Close one to start another.",
    );
    expect(button).toHaveAttribute("aria-describedby", reason.id);
  });

  it("disables New chat and every chat command on an archived Role", async () => {
    renderStrip(view(twoChats), true);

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
  });

  it("reports a refused New chat", async () => {
    mocks.create.mockResolvedValue({ code: "thread-limit", status: "error" });
    renderStrip(view(twoChats));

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

    it("edits the title in place and posts the lock it read", async () => {
      mocks.rename.mockResolvedValue({ status: "success" });
      renderStrip(view(twoChats));

      const input = await startRename("Fintech SDRs");
      expect(input).toHaveValue("Fintech SDRs");
      expect(input).toHaveFocus();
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
    });

    it("starts an untitled chat from an empty field", async () => {
      renderStrip(view(twoChats));
      const input = await startRename("New chat");
      expect(input).toHaveValue("");
    });

    it("cancels on Escape without saving", async () => {
      renderStrip(view(twoChats));

      const input = await startRename("Fintech SDRs");
      fireEvent.change(input, { target: { value: "Something else" } });
      fireEvent.keyDown(input, { key: "Escape" });

      expect(screen.queryByRole("textbox", { name: "Chat name" })).toBeNull();
      expect(mocks.rename).not.toHaveBeenCalled();
      expect(screen.getByRole("link", { name: "Fintech SDRs" })).toBeVisible();
    });

    it("cancels from its own button", async () => {
      renderStrip(view(twoChats));
      await startRename("Fintech SDRs");

      fireEvent.click(screen.getByRole("button", { name: "Cancel rename" }));

      expect(screen.queryByRole("textbox", { name: "Chat name" })).toBeNull();
      expect(mocks.rename).not.toHaveBeenCalled();
    });

    it("keeps the field open and says why when the name or lock is refused", async () => {
      mocks.rename.mockResolvedValue({ code: "conflict", status: "error" });
      renderStrip(view(twoChats));

      const input = await startRename("Fintech SDRs");
      fireEvent.submit(input.closest("form")!);

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Someone else changed this chat first. The strip is up to date.",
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

    it("confirms in a dialog that says it archives and can be restored", async () => {
      renderStrip(view(twoChats));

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
    });

    it("closing the viewed chat lands on its neighbour", async () => {
      renderStrip(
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

    it("closing the last tab of the viewed chat lands on the one before it", async () => {
      renderStrip(view(twoChats, { threadId: chatB }));

      const dialog = await startClose("New chat");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Close chat" }),
      );

      await waitFor(() => expect(mocks.archive).toHaveBeenCalledOnce());
      expect(
        (mocks.archive.mock.calls[0]![1] as FormData).get("landOnThreadId"),
      ).toBe(chatA);
    });

    it("closing a chat that is not the viewed one stays where the Member is", async () => {
      renderStrip(view(twoChats, { threadId: chatA }));

      const dialog = await startClose("New chat");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Close chat" }),
      );

      await waitFor(() => expect(mocks.archive).toHaveBeenCalledOnce());
      expect(
        (mocks.archive.mock.calls[0]![1] as FormData).get("landOnThreadId"),
      ).toBe(chatA);
    });

    it("closing the only chat lands on the bare tab", async () => {
      renderStrip(view([thread(chatA, 1, { title: "Fintech SDRs" })]));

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
        renderStrip(view(twoChats));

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

    it("lists them in a menu, newest closure first, each opening the chat read-only", async () => {
      renderStrip(view(withArchived));

      fireEvent.click(
        screen.getByRole("button", { name: "Archived chats (2)" }),
      );

      const items = await screen.findAllByRole("menuitem");
      expect(items.map((item) => item.textContent)).toEqual([
        expect.stringContaining("New chat"),
        expect.stringContaining("Old idea"),
      ]);
      expect(items[1]).toHaveAttribute(
        "href",
        `/roles/${roleId}/sourcing?thread=${chatC}`,
      );
      expect(items[1]).toHaveTextContent("Closed");
    });

    it("has no menu when nothing is archived", () => {
      renderStrip(view(twoChats));
      expect(
        screen.queryByRole("button", { name: /Archived chats/u }),
      ).toBeNull();
    });

    it("shows the viewed archived chat as the selected tab with a banner and Restore", () => {
      renderStrip(
        view(withArchived, { threadArchived: true, threadId: chatC }),
      );

      const nav = screen.getByRole("navigation", { name: "Chats" });
      const current = nav.querySelector('[aria-current="page"]');
      expect(current).toHaveTextContent("Old idea");
      expect(current).toHaveTextContent("Archived");
      expect(
        screen.getByText(
          "“Old idea” is archived and read-only. Restore it to keep working in it.",
        ),
      ).toBeVisible();
      expect(
        within(nav).queryByRole("button", { name: /Options for Old idea/u }),
      ).toBeNull();
    });

    it("restores the viewed archived chat", async () => {
      renderStrip(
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
      const { unmount } = renderStrip(
        view(withArchived, { threadArchived: true, threadId: chatC }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Restore chat" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "You already have the maximum number of chats open.",
      );
      unmount();

      renderStrip(
        view(withArchived, { threadArchived: true, threadId: chatC }),
        true,
      );
      expect(
        screen.getByRole("button", { name: "Restore chat" }),
      ).toBeDisabled();
    });
  });

  it("shows a dismissible notice when the URL named a chat that is not the Role's", () => {
    renderStrip(view(twoChats, { threadNotFound: true }));

    expect(
      screen.getByText(
        "That chat wasn't found, so the most recent chat is shown.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/That chat wasn't found/u)).toBeNull();
  });

  it("offers only New chat for a Role with no chat yet", () => {
    renderStrip(view([], { threadId: null }));

    expect(
      within(screen.getByRole("navigation", { name: "Chats" })).queryAllByRole(
        "link",
      ),
    ).toHaveLength(0);
    expect(screen.getByRole("button", { name: "New chat" })).toBeEnabled();
  });

  describe("refreshing a chat that is not in view", () => {
    it("polls while another chat is answering and the viewed one is idle", async () => {
      vi.useFakeTimers();
      renderStrip(
        view([
          thread(chatA, 1, { title: "Fintech SDRs" }),
          thread(chatB, 2, { hasActiveTurn: true }),
        ]),
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_100);
      });

      expect(mocks.refresh).toHaveBeenCalled();
    });

    it("leaves refreshing to the viewed chat when it is busy itself", async () => {
      vi.useFakeTimers();
      renderStrip(
        view(
          [
            thread(chatA, 1, { hasActiveTurn: true, title: "Fintech SDRs" }),
            thread(chatB, 2, { hasActiveTurn: true }),
          ],
          { hasActiveTurn: true },
        ),
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_100);
      });

      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("does not poll when nothing else is answering", async () => {
      vi.useFakeTimers();
      renderStrip(view(twoChats));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_100);
      });

      expect(mocks.refresh).not.toHaveBeenCalled();
    });
  });
});
