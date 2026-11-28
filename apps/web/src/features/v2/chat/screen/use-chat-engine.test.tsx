import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as shellProvider from "@/features/v2/shell/v2-shell-provider";

import { confirmationEntry, confirmationKey } from "./chat-engine";
import { defaultChatFocus } from "./chat-focus";
import { useChatEngine } from "./use-chat-engine";

vi.mock("@/features/v2/shell/v2-shell-provider", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/features/v2/shell/v2-shell-provider")
    >();

  return { ...actual, useV2Shell: vi.fn() };
});

const showToast = vi.fn();
// The sample chats hold four, two and two messages.
const sampleMessageCount = 8;

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function setup() {
  return renderHook(() => useChatEngine(defaultChatFocus));
}

describe("useChatEngine", () => {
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

  it("works for 600 ms, then answers, and takes one question at a time", async () => {
    const { result } = setup();

    act(() => {
      expect(result.current.send("How is this role doing?")).toBe(true);
      expect(result.current.send("Another question")).toBe(false);
    });
    expect(result.current.busy).toBe(true);
    expect(result.current.conversation.messages).toHaveLength(1);

    await wait(599);
    expect(result.current.busy).toBe(true);
    await wait(1);
    expect(result.current.busy).toBe(false);
    expect(result.current.conversation.messages).toHaveLength(2);
  });

  it("ignores an empty question", () => {
    const { result } = setup();

    act(() => {
      expect(result.current.send("   ")).toBe(false);
    });
    expect(result.current.busy).toBe(false);
  });

  it("drops an answer that arrives after New chat", async () => {
    const { result } = setup();

    act(() => {
      result.current.send("hello");
      result.current.newChat();
    });
    await wait(600);

    expect(result.current.busy).toBe(false);
    expect(
      result.current.state.conversations.flatMap(({ messages }) => messages),
    ).toHaveLength(sampleMessageCount);
  });

  it("runs a confirmation once however many times it is confirmed, then shows the done state", async () => {
    const { result } = setup();

    act(() => {
      result.current.send("Pause sourcing for this role");
    });
    await wait(600);

    const { id } = result.current.conversation;
    const messageId = result.current.conversation.messages[1]?.id ?? "";
    const key = confirmationKey(messageId, "confirmation.pause-sourcing");

    act(() => {
      result.current.confirm(id, messageId, "confirmation.pause-sourcing");
      result.current.confirm(id, messageId, "confirmation.pause-sourcing");
    });
    expect(confirmationEntry(result.current.state, id, key)).toMatchObject({
      state: { status: "running" },
      attempts: 1,
    });

    await wait(600);
    expect(confirmationEntry(result.current.state, id, key).state.status).toBe(
      "done",
    );
    expect(showToast).not.toHaveBeenCalled();
  });

  it("shows the outcome's toast once when a draft role is created", async () => {
    const { result } = setup();

    act(() => {
      result.current.send("Create a role called Founding Designer at Harbor");
    });
    await wait(600);

    const { id } = result.current.conversation;
    const messageId = result.current.conversation.messages[1]?.id ?? "";

    act(() => {
      result.current.confirm(id, messageId, "confirmation.create-draft-role");
      result.current.confirm(id, messageId, "confirmation.create-draft-role");
    });
    await wait(600);
    await wait(600);

    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith("Draft role created");
  });

  it("fails the stale proposal, then succeeds on Try again", async () => {
    const { result } = setup();

    act(() => {
      result.current.send("Approve Rahul Mehta");
    });
    await wait(600);

    const { id } = result.current.conversation;
    const messageId = result.current.conversation.messages[1]?.id ?? "";
    const key = confirmationKey(messageId, "confirmation.approve-rahul-stale");

    act(() => {
      result.current.confirm(id, messageId, "confirmation.approve-rahul-stale");
    });
    await wait(600);
    expect(confirmationEntry(result.current.state, id, key).state.status).toBe(
      "failed",
    );

    act(() => {
      result.current.confirm(id, messageId, "confirmation.approve-rahul-stale");
    });
    await wait(600);
    expect(confirmationEntry(result.current.state, id, key).state.status).toBe(
      "done",
    );
  });

  it("cancels a pending confirmation and then ignores a confirm", async () => {
    const { result } = setup();

    act(() => {
      result.current.send("Approve Rahul Mehta");
    });
    await wait(600);

    const { id } = result.current.conversation;
    const messageId = result.current.conversation.messages[1]?.id ?? "";
    const key = confirmationKey(messageId, "confirmation.approve-rahul-stale");

    act(() => {
      result.current.cancel(id, messageId, "confirmation.approve-rahul-stale");
      result.current.confirm(id, messageId, "confirmation.approve-rahul-stale");
    });
    await wait(600);

    expect(confirmationEntry(result.current.state, id, key).state.status).toBe(
      "cancelled",
    );
  });

  it("appends a confirmation card for a proposal and ignores an unknown one", () => {
    const { result } = setup();
    const { id } = result.current.conversation;

    act(() => {
      result.current.openConfirmation(id, "confirmation.approve-strong");
      result.current.openConfirmation(id, "confirmation.nope");
    });

    expect(result.current.conversation.messages).toHaveLength(1);
  });

  it("does nothing after unmount", async () => {
    const { result, unmount } = setup();

    act(() => {
      result.current.send("hello");
    });
    unmount();

    await expect(wait(600)).resolves.toBeUndefined();
  });
});
