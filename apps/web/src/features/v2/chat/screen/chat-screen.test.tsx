import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { sampleAccount } from "@/features/v2/sample-data/shared";
import { renderWithIntl } from "@/test/render-with-intl";

import * as shellProvider from "../../shell/v2-shell-provider";
import { defaultChatFocus } from "./chat-focus";
import { ChatScreen } from "./chat-screen";

vi.mock("../../shell/v2-shell-provider", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../shell/v2-shell-provider")>();

  return { ...actual, useV2Shell: vi.fn() };
});

const chat = englishMessages.V2.Chat.screen;
const showToast = vi.fn();

function renderScreen() {
  return renderWithIntl(<ChatScreen initialFocus={defaultChatFocus} />);
}

async function wait(ms = 600) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function box() {
  return screen.getByRole("textbox", { name: chat.composer.label });
}

function send() {
  return screen.getByRole("button", { name: chat.composer.send });
}

async function ask(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await wait();
}

describe("ChatScreen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    showToast.mockClear();
    vi.mocked(shellProvider.useV2Shell).mockReturnValue({
      heldReplyCount: 0,
      setHeldReplyCount: vi.fn(),
      showToast,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens on the question and the six suggestions", () => {
    renderScreen();

    expect(
      screen.getByRole("heading", { level: 1, name: chat.title }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: chat.empty.heading.replace("{name}", sampleAccount.name),
      }),
    ).toBeInTheDocument();
    const group = screen.getByRole("group", {
      name: chat.empty.suggestionsLabel,
    });

    expect(
      within(group)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(Object.values(chat.empty.suggestions));
  });

  it("answers a suggestion after working, and moves focus to the box", async () => {
    renderScreen();

    fireEvent.click(
      screen.getByRole("button", { name: chat.empty.suggestions.signals }),
    );

    const log = screen.getByRole("log", { name: chat.log.label });

    expect(within(log).getByText(chat.log.working)).toBeInTheDocument();
    expect(send()).toHaveAttribute("aria-disabled", "true");
    expect(box()).toHaveFocus();

    await wait();

    expect(within(log).queryByText(chat.log.working)).toBeNull();
    const answers = within(log).getAllByRole("article", {
      name: chat.log.assistant,
    });

    expect(answers).toHaveLength(1);
    expect(
      within(answers[0] as HTMLElement).getByText("Checked"),
    ).toBeInTheDocument();
    expect(
      within(answers[0] as HTMLElement)
        .getAllByRole("link", { name: "Database" })
        .map((link) => link.getAttribute("href")),
    ).toContain("/v2/database?company=string&role=fe&view=signals");
  });

  it("sends on Enter, adds a line on Shift+Enter, and ignores a composition", async () => {
    renderScreen();

    fireEvent.change(box(), { target: { value: "hello" } });
    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    expect(screen.queryByRole("log")).toBeNull();

    fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
    expect(screen.queryByRole("log")).toBeNull();

    fireEvent.keyDown(box(), { key: "Enter" });
    expect(screen.getByRole("log")).toBeInTheDocument();
    expect(box()).toHaveValue("");
    await wait();
  });

  it("never sends only whitespace, and keeps the box editable while working", async () => {
    renderScreen();

    fireEvent.change(box(), { target: { value: "   " } });
    expect(send()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(send());
    expect(screen.queryByRole("log")).toBeNull();
  });

  it("keeps the box and send inert while an answer is coming", async () => {
    renderScreen();

    fireEvent.change(box(), { target: { value: "hello" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    fireEvent.change(box(), { target: { value: "queued" } });
    fireEvent.keyDown(box(), { key: "Enter" });

    expect(box()).toHaveValue("queued");
    expect(send()).toHaveAttribute("aria-disabled", "true");
    expect(screen.getAllByRole("article", { name: chat.log.you })).toHaveLength(
      1,
    );
    await wait();
    expect(send()).not.toHaveAttribute("aria-disabled");
  });

  it("answers the fallback and its Ask this sends the prompt", async () => {
    renderScreen();
    await ask("hello there");

    const log = screen.getByRole("log");
    const askThis = within(log).getAllByRole("button", { name: "Ask this" });

    fireEvent.click(askThis[0] as HTMLElement);
    await wait();

    expect(
      within(log).getAllByRole("article", { name: chat.log.you }),
    ).toHaveLength(2);
    expect(
      within(log).getAllByRole("article", { name: chat.log.assistant }),
    ).toHaveLength(2);
  });

  it("confirms once on a double click, announces done and links to the screen", async () => {
    renderScreen();
    await ask("Pause sourcing for this role");

    const confirm = screen.getByRole("button", { name: "Confirm" });

    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await wait();

    expect(screen.getAllByText(/Sourcing is paused/u)).toHaveLength(1);
    expect(
      screen.getByRole("link", { name: "Open in Sourcing" }),
    ).toHaveAttribute(
      "href",
      "/v2/sourcing?company=string&role=fe&view=settings",
    );
  });

  it("cancels a confirmation", async () => {
    renderScreen();
    await ask("Pause sourcing for this role");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  });

  it("fails the stale proposal and succeeds on Try again", async () => {
    renderScreen();
    await ask("Approve Rahul Mehta");

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await wait();
    expect(screen.getByText(/review state changed/u)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await wait();
    expect(screen.getByText("Approved Rahul Mehta.")).toBeInTheDocument();
  });

  it("toasts when the draft role is created", async () => {
    renderScreen();
    await ask("Create a role called Founding Designer at Harbor");

    expect(screen.getByRole("button", { name: /^Company/u })).toHaveTextContent(
      "Harbor",
    );
    expect(screen.getByRole("button", { name: /^Role/u })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await wait();

    expect(showToast).toHaveBeenCalledWith("Draft role created");
    expect(screen.getByRole("link", { name: "Open in Roles" })).toHaveAttribute(
      "href",
      "/v2/roles?company=harbor&view=draft",
    );
  });

  it("opens each picker on its own, picks a company and its first role, and closes on Escape", () => {
    renderScreen();
    const company = screen.getByRole("button", { name: /^Company/u });
    const role = screen.getByRole("button", { name: /^Role/u });

    expect(company).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(company);
    expect(company).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("group", { name: chat.composer.companyOptions }),
    ).toBeVisible();

    fireEvent.click(role);
    expect(company).toHaveAttribute("aria-expanded", "false");
    expect(role).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(role, { key: "Escape" });
    expect(role).toHaveAttribute("aria-expanded", "false");
    expect(role).toHaveFocus();

    fireEvent.click(company);
    fireEvent.click(screen.getByRole("button", { name: "Northwind" }));
    expect(company).toHaveTextContent("Northwind");
    expect(role).toHaveTextContent("Senior Account Executive");
    expect(company).toHaveFocus();
  });

  it("keeps an answer's links on the focus it landed under when the pickers change", async () => {
    renderScreen();
    await ask("What needs my attention today?");

    const answer = screen.getByRole("article", { name: chat.log.assistant });
    const home = within(answer).getAllByRole("link", { name: "Home" });

    fireEvent.click(screen.getByRole("button", { name: /^Company/u }));
    fireEvent.click(screen.getByRole("button", { name: "Lumen" }));

    expect(home.at(-1)).toHaveAttribute("href", "/v2?company=string&role=fe");
  });

  it("searches the history, shows the no-match note, and opens a chat", async () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: chat.history.trigger }));
    await wait(100);
    expect(screen.getByText(chat.history.heading)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: chat.history.search }));
    const search = screen.getByRole("searchbox", {
      name: chat.history.searchLabel,
    });

    fireEvent.change(search, { target: { value: "north" } });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText(chat.history.noMatch)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: chat.history.clear }));
    expect(screen.queryByRole("searchbox")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: /Northwind outreach template/u }),
    );
    await wait(100);
    expect(
      screen.queryByRole("button", { name: /Northwind outreach template/u }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: /^Company/u })).toHaveTextContent(
      "Northwind",
    );
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
  });

  it("lists this chat as Just now and starts a New chat on the same focus", async () => {
    renderScreen();
    await ask("hello there");

    fireEvent.click(screen.getByRole("button", { name: chat.newChat }));
    expect(screen.queryByRole("log")).toBeNull();
    expect(box()).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: chat.history.trigger }));
    await wait(100);
    expect(screen.getByText(chat.history.justNow)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });
});
