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

import { SourcingChatList } from "./sourcing-chat-list";
import {
  SourcingComposerFocusProvider,
  useSourcingComposerFocus,
} from "./sourcing-composer-focus";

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
    newestRunSource: null,
    running: false,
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
    brainApproved: true,
    currentVersionId: null,
    hasActiveTurn: false,
    latestRun: null,
    lockVersion: null,
    roleId,
    runActive: false,
    turns: Object.freeze([]),
    versionMeta: null,
    threadId: viewed,
    threads: Object.freeze(threads),
    ...overrides,
  });
}

function renderList(
  workspace: SourcingWorkspaceView,
  roleArchived = false,
  footer?: React.ReactNode,
) {
  return renderWithIntl(
    <SourcingComposerFocusProvider>
      <SourcingChatList
        footer={footer}
        roleArchived={roleArchived}
        view={workspace}
      />
    </SourcingComposerFocusProvider>,
  );
}

const twoChats = [
  thread(chatA, 1, {
    lastActivityAt: "2026-10-03T00:00:00.000Z",
    title: "Fintech SDRs",
  }),
  thread(chatB, 2),
];

function chatLink(name: string | RegExp) {
  return screen.getByRole("link", { name });
}

describe("SourcingChatList", () => {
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

  it("is a navigation landmark with New persona first and every open chat a link", () => {
    renderList(view(twoChats));

    const nav = screen.getByRole("navigation", { name: "Chats" });
    const [first] = within(nav).getAllByRole("button");
    expect(first).toHaveAccessibleName("New persona");
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Fintech SDRs",
      "New chat",
    ]);
    expect(links[0]).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?thread=${chatA}`,
    );
  });

  it("lists chats newest activity first", () => {
    renderList(
      view([
        thread(chatA, 1, {
          lastActivityAt: "2026-10-01T00:00:00.000Z",
          title: "Oldest",
        }),
        thread(chatB, 2, {
          lastActivityAt: "2026-10-03T00:00:00.000Z",
          title: "Newest",
        }),
        thread(chatC, 3, {
          lastActivityAt: "2026-10-02T00:00:00.000Z",
          title: "Middle",
        }),
      ]),
    );
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["Newest", "Middle", "Oldest"],
    );
  });

  it("highlights the viewed chat with aria-current and leaves the others plain", () => {
    renderList(view(twoChats, { threadId: chatB }));

    expect(chatLink("New chat")).toHaveAttribute("aria-current", "page");
    expect(chatLink("Fintech SDRs")).not.toHaveAttribute("aria-current");
    expect(chatLink("New chat").className).toContain("bg-muted");
  });

  it("truncates a long title with an ellipsis and keeps the whole of it on hover", () => {
    const long = "A very long persona name that cannot fit the column";
    renderList(view([thread(chatA, 1, { title: long })]));
    const label = screen.getByText(long);
    expect(label).toHaveClass("truncate");
    expect(label).toHaveAttribute("title", long);
  });

  it("keeps only the chat in the link: nothing else of the URL survives", () => {
    mocks.search = `thread=${chatA}&run=r1&resultsPage=3&reviewRunsBefore=4&step=review`;
    renderList(view(twoChats));
    expect(chatLink("New chat")).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?thread=${chatB}`,
    );
  });

  it("gives a running chat a spinner and a name that says so, beside its full title", () => {
    renderList(
      view([
        thread(chatA, 1, {
          hasActiveTurn: true,
          running: true,
          title: "Fintech SDRs",
        }),
        thread(chatB, 2, { title: "NYC sellers" }),
      ]),
    );

    const running = chatLink("Fintech SDRs, working");
    expect(running.querySelector("svg.animate-spin")).toHaveClass(
      "motion-reduce:animate-none",
    );
    expect(running).toHaveTextContent("Fintech SDRs");
    expect(
      chatLink("NYC sellers").querySelector("svg.animate-spin"),
    ).toBeNull();
  });

  describe("opening another chat", () => {
    const opening = (title: string) =>
      englishMessages.Product.Common.opening.replace("{target}", title);

    it("marks the chosen chat current at once, with a status, until the server's chat matches", () => {
      const { rerender } = renderList(view(twoChats));
      expect(screen.getByRole("status")).toBeEmptyDOMElement();

      fireEvent.click(chatLink("New chat"));

      expect(chatLink("New chat")).toHaveAttribute("aria-current", "page");
      expect(chatLink("Fintech SDRs")).not.toHaveAttribute("aria-current");
      expect(screen.getByRole("status")).toHaveTextContent(opening("New chat"));

      rerender(
        <SourcingComposerFocusProvider>
          <SourcingChatList
            roleArchived={false}
            view={view(twoChats, { threadId: chatB })}
          />
        </SourcingComposerFocusProvider>,
      );

      expect(screen.getByRole("status")).toBeEmptyDOMElement();
      expect(chatLink("New chat")).toHaveAttribute("aria-current", "page");
    });

    it("drops the chosen chat when the URL moves on under the same chat", () => {
      const { rerender } = renderList(view(twoChats));
      fireEvent.click(chatLink("New chat"));
      expect(screen.getByRole("status")).not.toBeEmptyDOMElement();

      mocks.search = "thread=elsewhere";
      rerender(
        <SourcingComposerFocusProvider>
          <SourcingChatList roleArchived={false} view={view(twoChats)} />
        </SourcingComposerFocusProvider>,
      );

      expect(screen.getByRole("status")).toBeEmptyDOMElement();
      expect(chatLink("Fintech SDRs")).toHaveAttribute("aria-current", "page");
    });

    it("tells a drawer that a chat was chosen", () => {
      const onNavigate = vi.fn();
      renderWithIntl(
        <SourcingChatList
          onNavigate={onNavigate}
          roleArchived={false}
          view={view(twoChats)}
        />,
      );
      fireEvent.click(chatLink("New chat"));
      expect(onNavigate).toHaveBeenCalledOnce();
    });
  });

  describe("New persona", () => {
    it("opens a blank chat with a fresh key and no other field", async () => {
      renderList(view(twoChats));

      fireEvent.click(screen.getByRole("button", { name: "New persona" }));

      await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
      const form = mocks.create.mock.calls[0]![1] as FormData;
      expect(form.get("roleId")).toBe(roleId);
      expect(form.get("idempotencyKey")).toMatch(/^[0-9a-f-]{36}$/u);
      expect([...form.keys()].sort()).toEqual(["idempotencyKey", "roleId"]);
    });

    it("drops its ask for the composer's focus when the action answers instead of redirecting", async () => {
      let asked: boolean | null = null;
      mocks.create.mockResolvedValueOnce({
        code: "thread-limit",
        status: "error",
      });
      function FocusProbe() {
        const focus = useSourcingComposerFocus();
        return (
          <button
            onClick={() => {
              asked = focus?.consume() ?? null;
            }}
            type="button"
          >
            probe
          </button>
        );
      }
      renderWithIntl(
        <SourcingComposerFocusProvider>
          <SourcingChatList roleArchived={false} view={view(twoChats)} />
          <FocusProbe />
        </SourcingComposerFocusProvider>,
      );

      fireEvent.click(screen.getByRole("button", { name: "New persona" }));
      await screen.findByRole("alert");
      fireEvent.click(screen.getByRole("button", { name: "probe" }));

      expect(asked).toBe(false);
    });

    it("keeps the ask while the action is still going", async () => {
      let asked: boolean | null = null;
      let settle: (state: SourcingThreadActionState) => void = () => {};
      mocks.create.mockImplementationOnce(
        () =>
          new Promise<SourcingThreadActionState>((resolve) => {
            settle = resolve;
          }),
      );
      function FocusProbe() {
        const focus = useSourcingComposerFocus();
        return (
          <button
            onClick={() => {
              asked = focus?.consume() ?? null;
            }}
            type="button"
          >
            probe
          </button>
        );
      }
      renderWithIntl(
        <SourcingComposerFocusProvider>
          <SourcingChatList roleArchived={false} view={view(twoChats)} />
          <FocusProbe />
        </SourcingComposerFocusProvider>,
      );

      fireEvent.click(screen.getByRole("button", { name: "New persona" }));
      await waitFor(() => expect(mocks.create).toHaveBeenCalled());
      fireEvent.click(screen.getByRole("button", { name: "probe" }));
      expect(asked).toBe(true);
      await act(async () => settle({ status: "idle" }));
    });

    it("is disabled with its reason at the open-chat limit", () => {
      renderList(view(twoChats, { threadsBlockedReason: "limit_reached" }));

      const button = screen.getByRole("button", { name: "New persona" });
      expect(button).toBeDisabled();
      const reason = screen.getByText(
        "You can keep 10 chats open. Close one to start another.",
      );
      expect(button).toHaveAttribute("aria-describedby", reason.id);
    });

    it("is disabled on an archived Role, where every chat command is too", async () => {
      renderList(view(twoChats), true);

      expect(
        screen.getByRole("button", { name: "New persona" }),
      ).toBeDisabled();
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

    it("reports a refused New persona", async () => {
      mocks.create.mockResolvedValue({ code: "thread-limit", status: "error" });
      renderList(view(twoChats));

      fireEvent.click(screen.getByRole("button", { name: "New persona" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "You already have the maximum number of chats open. Close one first.",
      );
    });

    it("stays available for a Role with no chat yet", () => {
      renderList(view([], { threadId: null }));
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.getByRole("button", { name: "New persona" })).toBeEnabled();
    });
  });

  describe("rename", () => {
    async function startRename(title: string) {
      fireEvent.click(
        screen.getByRole("button", { name: `Options for ${title}` }),
      );
      fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
      return screen.findByRole("textbox", { name: "Chat name" });
    }

    it("edits the title in place of the row and posts the lock it read", async () => {
      mocks.rename.mockResolvedValue({ status: "success" });
      renderList(view(twoChats));

      const input = await startRename("Fintech SDRs");
      expect(input).toHaveValue("Fintech SDRs");
      expect(input).toHaveFocus();
      expect(screen.queryByRole("link", { name: "Fintech SDRs" })).toBeNull();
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

    it("renames a chat that is not the viewed one", async () => {
      mocks.rename.mockResolvedValue({ status: "success" });
      renderList(view(twoChats, { threadId: chatB }));

      const input = await startRename("Fintech SDRs");
      fireEvent.change(input, { target: { value: "Renamed" } });
      fireEvent.submit(input.closest("form")!);

      await waitFor(() => expect(mocks.rename).toHaveBeenCalledOnce());
      expect((mocks.rename.mock.calls[0]![1] as FormData).get("threadId")).toBe(
        chatA,
      );
    });

    it("starts an untitled chat from an empty field", async () => {
      renderList(view(twoChats, { threadId: chatB }));
      expect(await startRename("New chat")).toHaveValue("");
    });

    it("cancels on Escape without saving and returns focus to the options button", async () => {
      renderList(view(twoChats));

      const input = await startRename("Fintech SDRs");
      fireEvent.change(input, { target: { value: "Something else" } });
      fireEvent.keyDown(input, { key: "Escape" });

      expect(screen.queryByRole("textbox", { name: "Chat name" })).toBeNull();
      expect(mocks.rename).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Options for Fintech SDRs" }),
        ).toHaveFocus(),
      );
    });

    it("cancels from its own button", async () => {
      renderList(view(twoChats));
      await startRename("Fintech SDRs");

      fireEvent.click(screen.getByRole("button", { name: "Cancel rename" }));

      expect(screen.queryByRole("textbox", { name: "Chat name" })).toBeNull();
      expect(mocks.rename).not.toHaveBeenCalled();
    });

    it("keeps the field open and says why when the name or lock is refused", async () => {
      mocks.rename.mockResolvedValue({ code: "conflict", status: "error" });
      renderList(view(twoChats));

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

    it("confirms in a dialog that says it archives, and Keep open returns focus to the options button", async () => {
      renderList(view(twoChats));

      const dialog = await startClose("Fintech SDRs");

      expect(dialog).toHaveAccessibleName("Close “Fintech SDRs”?");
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

    it("closing the viewed chat lands on the next chat in the list", async () => {
      renderList(
        view(
          [
            thread(chatA, 1, {
              lastActivityAt: "2026-10-04T00:00:00.000Z",
              title: "Fintech SDRs",
            }),
            thread(chatB, 2, { lastActivityAt: "2026-10-03T00:00:00.000Z" }),
            thread(chatC, 3, {
              lastActivityAt: "2026-10-02T00:00:00.000Z",
              title: "NYC sellers",
            }),
          ],
          { threadId: chatB },
        ),
      );

      const dialog = await startClose("New chat");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Close chat" }),
      );

      await waitFor(() => expect(mocks.archive).toHaveBeenCalledOnce());
      expect(
        Object.fromEntries(
          (mocks.archive.mock.calls[0]![1] as FormData).entries(),
        ),
      ).toEqual({ landOnThreadId: chatC, roleId, threadId: chatB });
    });

    it("closing the last chat in the list lands on the one before it", async () => {
      renderList(view(twoChats, { threadId: chatB }));

      const dialog = await startClose("New chat");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Close chat" }),
      );

      await waitFor(() => expect(mocks.archive).toHaveBeenCalledOnce());
      expect(
        (mocks.archive.mock.calls[0]![1] as FormData).get("landOnThreadId"),
      ).toBe(chatA);
    });

    it("closing a chat that is not the viewed one stays on the viewed chat", async () => {
      renderList(view(twoChats, { threadId: chatB }));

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
      renderList(view([thread(chatA, 1, { title: "Fintech SDRs" })]));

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
        renderList(view(twoChats));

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

    it("lists them below a divider under Archived, newest closure first, each a link to read it", () => {
      const { container } = renderList(view(withArchived));

      const section = screen.getByRole("region", { name: "Archived" });
      const links = within(section).getAllByRole("link");
      expect(links.map((link) => link.textContent)).toEqual([
        expect.stringContaining("New chat"),
        expect.stringContaining("Old idea"),
      ]);
      expect(links[1]).toHaveAttribute(
        "href",
        `/roles/${roleId}/sourcing?thread=${chatC}`,
      );
      expect(links[1]).toHaveTextContent("Closed");
      expect(within(section).queryByText("Fintech SDRs")).toBeNull();
      const separator = container.querySelector('[data-slot="separator"]');
      expect(separator).not.toBeNull();
      expect(
        separator!.compareDocumentPosition(section) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("has no divider or archived group when nothing is archived", () => {
      const { container } = renderList(view(twoChats));
      expect(screen.queryByRole("region", { name: "Archived" })).toBeNull();
      expect(container.querySelector('[data-slot="separator"]')).toBeNull();
    });

    it("offers no options on an archived chat, only Restore", () => {
      renderList(view(withArchived, { threadArchived: true, threadId: chatC }));
      expect(
        screen
          .getAllByRole("button", { name: /^Options for/u })
          .map((button) => button.getAttribute("aria-label")),
      ).toEqual(["Options for Fintech SDRs"]);
      expect(screen.getAllByRole("button", { name: /^Restore/u })).toHaveLength(
        2,
      );
    });

    it("marks the viewed archived chat current", () => {
      renderList(view(withArchived, { threadArchived: true, threadId: chatC }));
      expect(
        screen
          .getAllByRole("link")
          .filter((link) => link.hasAttribute("aria-current")),
      ).toHaveLength(1);
      expect(chatLink(/Old idea/u)).toHaveAttribute("aria-current", "page");
    });

    it("restores the chat it is pressed on", async () => {
      renderList(view(withArchived));

      fireEvent.click(screen.getByRole("button", { name: "Restore Old idea" }));

      await waitFor(() => expect(mocks.restore).toHaveBeenCalledOnce());
      expect(
        Object.fromEntries(
          (mocks.restore.mock.calls[0]![1] as FormData).entries(),
        ),
      ).toEqual({ roleId, threadId: chatC });
    });

    it("reports a refused restore in that row, and disables it on an archived Role", async () => {
      mocks.restore.mockResolvedValue({
        code: "thread-limit",
        status: "error",
      });
      const { unmount } = renderList(view(withArchived));
      fireEvent.click(screen.getByRole("button", { name: "Restore Old idea" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "You already have the maximum number of chats open.",
      );
      unmount();

      renderList(view(withArchived), true);
      expect(
        screen.getByRole("button", { name: "Restore Old idea" }),
      ).toBeDisabled();
    });

    it("still offers the archived chats for a Role whose chats are all archived", () => {
      renderList(
        view([thread(chatC, 3, { archivedAt, title: "Old idea" })], {
          threadId: null,
        }),
      );
      expect(
        within(screen.getByRole("region", { name: "Archived" })).getByRole(
          "link",
        ),
      ).toHaveTextContent("Old idea");
      expect(screen.getByRole("button", { name: "New persona" })).toBeEnabled();
    });
  });

  it("shows a dismissible notice when the URL named a chat that is not the Role's", () => {
    renderList(view(twoChats, { threadNotFound: true }));

    expect(
      screen.getByText(
        "That chat wasn't found, so the most recent chat is shown.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/That chat wasn't found/u)).toBeNull();
  });

  it("holds an empty slot for the Calibration card and draws what fills it", () => {
    const { rerender } = renderList(view(twoChats));
    expect(screen.queryByText("Calibration slot")).toBeNull();

    rerender(
      <SourcingComposerFocusProvider>
        <SourcingChatList
          footer={<p>Calibration slot</p>}
          roleArchived={false}
          view={view(twoChats)}
        />
      </SourcingComposerFocusProvider>,
    );
    expect(screen.getByText("Calibration slot")).toBeVisible();
  });

  describe("the status poller", () => {
    it("is held while a new persona is being opened, and only then", async () => {
      let settle: (state: SourcingThreadActionState) => void = () => {};
      mocks.create.mockImplementationOnce(
        () =>
          new Promise<SourcingThreadActionState>((resolve) => {
            settle = resolve;
          }),
      );
      renderList(view(twoChats));
      expect(mocks.pollHold).not.toHaveBeenCalledWith(true);

      fireEvent.click(screen.getByRole("button", { name: "New persona" }));
      await waitFor(() => expect(mocks.pollHold).toHaveBeenCalledWith(true));

      mocks.pollHold.mockClear();
      await act(async () => settle({ status: "idle" }));
      await waitFor(() => expect(mocks.pollHold).toHaveBeenCalled());
      expect(mocks.pollHold).not.toHaveBeenCalledWith(true);
    });

    it("is not polled for by the list itself", async () => {
      vi.useFakeTimers();
      renderList(
        view([
          thread(chatA, 1, { title: "Fintech SDRs" }),
          thread(chatB, 2, { hasActiveTurn: true, running: true }),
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
