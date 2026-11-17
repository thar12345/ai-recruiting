import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  archive: vi.fn(),
  focus: vi.fn(),
  rename: vi.fn(),
  restore: vi.fn(),
  visibility: vi.fn(),
}));
vi.mock("@/features/chat/chat-focus-search-actions", () => ({
  searchChatFocusCompaniesAction: vi.fn(),
}));
vi.mock("@/features/chat/conversation-actions", () => ({
  archiveConversationAction: actions.archive,
  renameConversationAction: actions.rename,
  restoreConversationAction: actions.restore,
  setConversationFocusAction: actions.focus,
  setConversationVisibilityAction: actions.visibility,
}));

import type { ChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import type { ConversationView } from "@/features/chat/conversation-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { ChatDetailsPanel } from "./chat-details-panel";

const chatId = "00000000-0000-4000-8000-000000000201";
const options: ChatFocusOptions = {
  companies: [{ companyId: "company-a", name: "Acme" }],
  roles: [
    {
      companyId: "company-a",
      companyName: "Acme",
      roleId: "role-a1",
      status: "active",
      title: "Founding Engineer",
    },
  ],
};
const view: ConversationView = {
  archived: false,
  focus: {
    companyId: "company-a",
    companyName: "Acme",
    roleId: "role-a1",
    roleName: "Founding Engineer",
  },
  hasMore: false,
  id: chatId,
  isOwner: true,
  latestTurn: null,
  lockVersion: "7",
  title: "Acme search",
  turns: [],
  visibility: "private",
};

async function panel(model: ConversationView = view) {
  renderWithIntl(
    <ChatDetailsPanel
      finalFocus={undefined}
      onOpenChange={vi.fn()}
      open
      options={options}
      view={model}
    />,
  );
  return screen.findByRole("dialog", { name: "Chat details" });
}

function submitted(mock: ReturnType<typeof vi.fn>): FormData {
  return mock.mock.calls[0]![1] as FormData;
}

describe("ChatDetailsPanel", () => {
  beforeEach(() => {
    for (const action of Object.values(actions)) {
      action.mockReset();
      action.mockResolvedValue({ status: "success" });
    }
  });

  it("renames with the version the Member saw", async () => {
    const dialog = await panel();
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Chat name" }),
      {
        target: { value: "Renamed" },
      },
    );
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save name" }),
      );
    });
    const form = submitted(actions.rename);
    expect(Object.fromEntries(form.entries())).toEqual({
      conversationId: chatId,
      expectedLockVersion: "7",
      title: "Renamed",
    });
    expect(within(dialog).getAllByText("Saved.").length).toBeGreaterThan(0);
  });

  it("saves the focus with the ids of the picked Company and Role", async () => {
    const dialog = await panel();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save focus" }),
      );
    });
    expect(Object.fromEntries(submitted(actions.focus).entries())).toEqual({
      companyId: "company-a",
      conversationId: chatId,
      expectedLockVersion: "7",
      roleId: "role-a1",
    });
  });

  it("saves sharing as link once picked", async () => {
    const dialog = await panel();
    fireEvent.click(
      within(dialog).getByRole("radio", { name: "Teammates with the link" }),
    );
    expect(
      within(dialog).getByText(/can read the chat. They can't reply/u),
    ).toBeVisible();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save sharing" }),
      );
    });
    expect(Object.fromEntries(submitted(actions.visibility).entries())).toEqual(
      {
        conversationId: chatId,
        expectedLockVersion: "7",
        visibility: "link",
      },
    );
  });

  it("archives, and says to wait while an answer runs", async () => {
    actions.archive.mockResolvedValue({ code: "busy", status: "error" });
    const dialog = await panel();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Archive chat" }),
      );
    });
    expect(Object.fromEntries(submitted(actions.archive).entries())).toEqual({
      conversationId: chatId,
      expectedLockVersion: "7",
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Wait for the answer to finish, or stop it",
    );
  });

  it("restores an archived chat through the restore action", async () => {
    const dialog = await panel({ ...view, archived: true });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Restore chat" }),
      );
    });
    expect(actions.restore).toHaveBeenCalledOnce();
    expect(actions.archive).not.toHaveBeenCalled();
  });

  it("explains a stale version in words", async () => {
    actions.rename.mockResolvedValue({ code: "conflict", status: "error" });
    const dialog = await panel();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save name" }),
      );
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "This chat changed in the meantime",
    );
  });

  it("copies the link of a shared chat and says so", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const dialog = await panel({ ...view, visibility: "link" });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Copy link" }),
      );
    });
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/chat/${chatId}`);
    expect(within(dialog).getByText("Link copied.")).toBeVisible();
  });

  it("names a Company and Role the lists did not hold, so the pickers never open blank", async () => {
    const dialog = await panel({
      ...view,
      focus: {
        companyId: "company-z",
        companyName: "Zed Industries",
        roleId: "role-z",
        roleName: "Archivist",
      },
    });
    expect(
      within(dialog).getByRole("combobox", { name: "Company" }),
    ).toHaveValue("Zed Industries");
    expect(
      within(dialog).getByRole("combobox", { name: "Role" }),
    ).toHaveTextContent("Archivist");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Open company options" }),
      );
    });
    expect(
      await screen.findByRole("option", {
        name: "Zed Industries",
        selected: true,
      }),
    ).toBeVisible();
  });
});
