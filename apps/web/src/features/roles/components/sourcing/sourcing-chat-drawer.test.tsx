import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { soleThreadView } from "@/test/sourcing-thread-view";

vi.mock("@/features/roles/sourcing-actions", () => ({
  archiveSourcingChatThreadAction: vi.fn(async () => ({ status: "idle" })),
  createSourcingChatThreadAction: vi.fn(async () => ({ status: "idle" })),
  renameSourcingChatThreadAction: vi.fn(async () => ({ status: "idle" })),
  restoreSourcingChatThreadAction: vi.fn(async () => ({ status: "idle" })),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
}));

vi.mock("next/link", () => import("@/test/next-link-stub"));

vi.mock("./sourcing-status-poller", () => ({
  useSourcingPollHold: () => undefined,
}));

import { SourcingChatDrawer } from "./sourcing-chat-drawer";

const roleId = "11111111-1111-4111-8111-111111111111";
const chatA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const chatB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const threads = [
  {
    ...soleThreadView.threads[0]!,
    id: chatA,
    lastActivityAt: "2026-10-03T00:00:00.000Z",
    title: "Fintech SDRs",
  },
  { ...soleThreadView.threads[0]!, id: chatB, title: null },
];

function view(
  overrides: Partial<SourcingWorkspaceView> = {},
): SourcingWorkspaceView {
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
    threadId: chatA,
    threadTitle: "Fintech SDRs",
    threads: Object.freeze(threads),
    ...overrides,
  });
}

function strip() {
  return screen.getByRole("button", { name: /^Open chat list/u });
}

describe("SourcingChatDrawer", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("draws a strip with the current chat's title and a list icon, shown only below the desktop breakpoint", () => {
    renderWithIntl(<SourcingChatDrawer roleArchived={false} view={view()} />);

    expect(strip()).toHaveAccessibleName("Open chat list: Fintech SDRs");
    expect(strip()).toHaveTextContent("Fintech SDRs");
    expect(strip().querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(strip()).toHaveClass("lg:hidden", "min-h-11");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reads an unnamed chat as New chat", () => {
    renderWithIntl(
      <SourcingChatDrawer
        roleArchived={false}
        view={view({ threadId: chatB, threadTitle: null })}
      />,
    );
    expect(strip()).toHaveAccessibleName("Open chat list: New chat");
  });

  it("opens the chat list in a drawer when the strip is activated", async () => {
    renderWithIntl(<SourcingChatDrawer roleArchived={false} view={view()} />);

    fireEvent.click(strip());

    const dialog = await screen.findByRole("dialog", { name: "Chats" });
    expect(dialog).toHaveAttribute("data-side", "left");
    expect(
      within(dialog).getByRole("button", { name: "New persona" }),
    ).toBeVisible();
    expect(
      within(dialog)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Fintech SDRs", "New chat"]);
  });

  it("closes on Escape and returns focus to the strip", async () => {
    renderWithIntl(<SourcingChatDrawer roleArchived={false} view={view()} />);
    fireEvent.click(strip());
    const dialog = await screen.findByRole("dialog");

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(strip()).toHaveFocus());
  });

  it("closes from its own close button and returns focus to the strip", async () => {
    renderWithIntl(<SourcingChatDrawer roleArchived={false} view={view()} />);
    fireEvent.click(strip());

    fireEvent.click(
      await screen.findByRole("button", { name: "Close chat list" }),
    );

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(strip()).toHaveFocus());
  });

  it("stays open with the choice marked when another chat is chosen", async () => {
    renderWithIntl(<SourcingChatDrawer roleArchived={false} view={view()} />);
    fireEvent.click(strip());

    fireEvent.click(await screen.findByRole("link", { name: "New chat" }));

    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByRole("link", { name: "New chat" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("closes when the chat already in view is chosen", async () => {
    renderWithIntl(<SourcingChatDrawer roleArchived={false} view={view()} />);
    fireEvent.click(strip());

    fireEvent.click(await screen.findByRole("link", { name: "Fintech SDRs" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(strip()).toHaveFocus());
  });

  it("closes once the chat in view changes, as it does after New persona", async () => {
    const { rerender } = renderWithIntl(
      <SourcingChatDrawer roleArchived={false} view={view()} />,
    );
    fireEvent.click(strip());
    await screen.findByRole("dialog");

    rerender(
      <SourcingChatDrawer
        roleArchived={false}
        view={view({ threadId: chatB, threadTitle: null })}
      />,
    );

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(strip()).toHaveAccessibleName("Open chat list: New chat");
  });

  it("holds the footer slot for the Calibration card", async () => {
    renderWithIntl(
      <SourcingChatDrawer
        footer={<p>Calibration slot</p>}
        roleArchived={false}
        view={view()}
      />,
    );
    fireEvent.click(strip());
    expect(await screen.findByText("Calibration slot")).toBeVisible();
  });
});
