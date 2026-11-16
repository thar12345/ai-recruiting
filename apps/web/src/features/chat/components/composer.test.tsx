import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { Composer } from "./composer";
import type { ComposerNoticeCode } from "@/features/chat/runtime/use-agent-turn";

function Harness({
  initial = "",
  notice = null,
  onSend = vi.fn(),
  onStop = vi.fn(),
  running = false,
  stopDisabled = false,
}: Readonly<{
  initial?: string;
  notice?: ComposerNoticeCode | null;
  onSend?: () => void;
  onStop?: () => void;
  running?: boolean;
  stopDisabled?: boolean;
}>) {
  const [value, setValue] = useState(initial);
  return (
    <Composer
      maxLength={8000}
      notice={notice}
      onSend={onSend}
      onStop={onStop}
      onValueChange={setValue}
      running={running}
      stopDisabled={stopDisabled}
      value={value}
    />
  );
}

describe("Composer", () => {
  it("sends on Enter and keeps Shift and Enter for a new line", () => {
    const onSend = vi.fn();
    renderWithIntl(<Harness initial="Hello" onSend={onSend} />);
    const box = screen.getByRole("textbox", { name: "Message" });

    expect(fireEvent.keyDown(box, { key: "Enter", shiftKey: true })).toBe(true);
    expect(onSend).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(box, { key: "Enter" })).toBe(false);
    expect(onSend).toHaveBeenCalledOnce();
  });

  it("does not send on Enter while an input method is composing", () => {
    const onSend = vi.fn();
    renderWithIntl(<Harness initial="Hello" onSend={onSend} />);
    fireEvent.keyDown(screen.getByRole("textbox"), {
      isComposing: true,
      key: "Enter",
    });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("sends nothing for an empty or blank message, and disables Send", () => {
    const onSend = vi.fn();
    renderWithIntl(<Harness initial="   " onSend={onSend} />);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("sends from the Send button and takes the typed words", () => {
    const onSend = vi.fn();
    renderWithIntl(<Harness onSend={onSend} />);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Help with the Acme role" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledOnce();
  });

  it("limits the message to the character maximum", () => {
    renderWithIntl(<Harness />);
    expect(screen.getByRole("textbox")).toHaveAttribute("maxlength", "8000");
  });

  it("turns Send into Stop while an answer runs, and Stop stops", () => {
    const onStop = vi.fn();
    const onSend = vi.fn();
    renderWithIntl(
      <Harness initial="More" onSend={onSend} onStop={onStop} running />,
    );
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledOnce();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("shows a disabled Starting while there is nothing to stop yet", () => {
    renderWithIntl(<Harness running stopDisabled />);
    expect(screen.getByRole("button", { name: "Starting" })).toBeDisabled();
  });

  it.each([
    ["turn_in_progress", "An answer is already on its way"],
    ["member_rate_limited", "You're sending messages quickly"],
    ["member_turn_limit", "Several of your chats are answering"],
    ["conversation_archived", "This chat is archived"],
    ["prompt_unavailable", "Chat isn't available on this server yet"],
    ["configuration_unavailable", "Chat isn't available on this server yet"],
    ["not_found", "That chat or focus couldn't be found"],
    ["payload_too_large", "That message is too long"],
    ["stop_failed", "That answer couldn't be stopped"],
    ["unavailable", "Something went wrong"],
    ["invalid_request", "Something went wrong"],
  ] as const)("explains %s in words, never the code", (code, text) => {
    renderWithIntl(<Harness notice={code} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent(code);
    expect(screen.getByRole("textbox")).toHaveAccessibleDescription(
      expect.stringContaining(text),
    );
  });

  describe("a paste longer than a message", () => {
    const pasteOf = (text: string) => ({
      clipboardData: { getData: () => text },
    });
    const notice =
      "Too long for a message. To add a transcript to a Role, ask me to add it and use the card.";

    it("is refused, not cut, and says where a transcript goes", () => {
      renderWithIntl(<Harness initial="Hello" />);
      const box = screen.getByRole("textbox", { name: "Message" });

      // fireEvent returns false when the handler prevented the default paste.
      expect(fireEvent.paste(box, pasteOf("a".repeat(8_000)))).toBe(false);

      expect(box).toHaveValue("Hello");
      expect(screen.getByRole("status")).toHaveTextContent(notice);
      expect(box).toHaveAccessibleDescription(
        expect.stringContaining("Too long for a message"),
      );
    });

    it("is refused when the paste alone is over the limit", () => {
      renderWithIntl(<Harness />);

      expect(
        fireEvent.paste(
          screen.getByRole("textbox", { name: "Message" }),
          pasteOf("a".repeat(120_000)),
        ),
      ).toBe(false);
      expect(screen.getByText(notice)).toBeVisible();
    });

    it("lets a paste that fits through without a notice", () => {
      renderWithIntl(<Harness initial="Hello" />);

      expect(
        fireEvent.paste(
          screen.getByRole("textbox", { name: "Message" }),
          pasteOf("a".repeat(7_995)),
        ),
      ).toBe(true);
      expect(screen.queryByText(notice)).toBeNull();
    });

    it("counts the selection a paste replaces", () => {
      renderWithIntl(<Harness initial={"b".repeat(5)} />);
      const box = screen.getByRole("textbox", { name: "Message" });
      (box as HTMLTextAreaElement).setSelectionRange(0, 5);

      expect(fireEvent.paste(box, pasteOf("a".repeat(8_000)))).toBe(true);
      expect(screen.queryByText(notice)).toBeNull();
    });

    it("takes the notice away once the Member types again or pastes something that fits", () => {
      renderWithIntl(<Harness initial="Hello" />);
      const box = screen.getByRole("textbox", { name: "Message" });

      fireEvent.paste(box, pasteOf("a".repeat(9_000)));
      expect(screen.getByText(notice)).toBeVisible();
      fireEvent.change(box, { target: { value: "Hello there" } });
      expect(screen.queryByText(notice)).toBeNull();

      fireEvent.paste(box, pasteOf("a".repeat(9_000)));
      expect(screen.getByText(notice)).toBeVisible();
      fireEvent.paste(box, pasteOf("ok"));
      expect(screen.queryByText(notice)).toBeNull();
    });
  });
});
