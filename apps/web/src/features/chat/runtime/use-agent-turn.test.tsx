import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { LiveTurn } from "./live-turn";
import type { TurnBody, TurnClientResult } from "./turn-client";

const postTurn = vi.hoisted(() => vi.fn());
vi.mock("./turn-client", () => ({ postTurn }));

import {
  useAgentTurn,
  type AgentTurnDependencies,
  type SendTurnRequest,
} from "./use-agent-turn";

const conversationId = "00000000-0000-4000-8000-000000000201";
const otherId = "00000000-0000-4000-8000-000000000202";
const turnId = "00000000-0000-4000-8000-000000000101";
const otherTurnId = "00000000-0000-4000-8000-000000000102";
const turn = (
  status: LiveTurn["status"] = "running",
  extra: Partial<LiveTurn> = {},
): LiveTurn => ({
  blocks: [],
  conversationId,
  errorCode: null,
  memberText: null,
  sequence: 1,
  status,
  turnId,
  ...extra,
});
const otherTurn = (status: LiveTurn["status"] = "running"): LiveTurn =>
  turn(status, { conversationId: otherId, turnId: otherTurnId });

const home: SendTurnRequest = {
  conversationId: null,
  focus: null,
  message: "Hello",
  retryOfTurnId: null,
};
const inChat: SendTurnRequest = { ...home, conversationId };
const inOther: SendTurnRequest = { ...home, conversationId: otherId };

function setup(pathname = "/chat") {
  const navigate = { moveTo: vi.fn(), push: vi.fn(), refresh: vi.fn() };
  const markViewed = vi.fn(async () => undefined);
  const stop = vi.fn(async () => "stopped" as const);
  let keys = 0;
  const dependencies = (path: string): AgentTurnDependencies => ({
    fetch: vi.fn() as unknown as typeof fetch,
    markViewed,
    navigate,
    newKey: () =>
      `00000000-0000-4000-8000-0000000004${String((keys += 1)).padStart(2, "0")}`,
    pathname: path,
    stop,
  });
  const view = renderHook(
    ({ path }: { path: string }) => useAgentTurn(dependencies(path)),
    { initialProps: { path: pathname } },
  );
  const state = (id: string | null) => view.result.current.forConversation(id);
  return { markViewed, navigate, state, stop, view };
}

function bodyOf(call: number): TurnBody {
  return postTurn.mock.calls[call]![0].body as TurnBody;
}

/** A request that stays open until `finish` is called, and can show turns. */
function openRequest() {
  const handles: {
    finish: (result: TurnClientResult) => void;
    show: (turn: LiveTurn) => void;
    signal: AbortSignal;
  }[] = [];
  postTurn.mockImplementation(({ onTurn, signal }) => {
    return new Promise<TurnClientResult>((resolve) => {
      handles.push({ finish: resolve, show: onTurn, signal });
    });
  });
  return handles;
}

describe("useAgentTurn", () => {
  beforeEach(() => {
    postTurn.mockReset();
  });

  it("sends the message and moves a new chat to its own address on the first part", async () => {
    postTurn.mockImplementation(async ({ onTurn }) => {
      onTurn(turn());
      onTurn(turn());
      return { kind: "finished", turn: turn("succeeded") };
    });
    const { navigate, state, view } = setup("/chat");

    await act(async () => view.result.current.send(home));

    expect(bodyOf(0)).toMatchObject({
      conversationId: null,
      message: "Hello",
      retryOfTurnId: null,
    });
    expect(navigate.moveTo).toHaveBeenCalledExactlyOnceWith(
      `/chat/${conversationId}`,
    );
    // The turn is now the chat's own, not the new chat's.
    expect(state(conversationId).live).toMatchObject({ status: "running" });
    expect(state(null).live).toBeNull();
  });

  it("keeps the words sent with the live turn, and shows them before the stream answers", async () => {
    const handles = openRequest();
    const { state, view } = setup(`/chat/${conversationId}`);
    let sending: Promise<void> = Promise.resolve();
    act(() => {
      sending = view.result.current.send(inChat);
    });
    await waitFor(() =>
      expect(state(conversationId).outgoing).toEqual({
        conversationId,
        message: "Hello",
      }),
    );
    expect(state(conversationId).pending).toBe(true);
    act(() => handles[0]!.show(turn()));
    expect(state(conversationId).outgoing).toBeNull();
    expect(state(conversationId).pending).toBe(false);
    expect(state(conversationId).live?.memberText).toBe("Hello");
    await act(async () => {
      handles[0]!.finish({ kind: "finished", turn: turn("succeeded") });
      await sending;
    });
  });

  it("shows no outgoing words for a retry, and clears them when the request is refused", async () => {
    postTurn.mockResolvedValue({
      code: "turn_in_progress",
      conversationId: null,
      kind: "refused",
    });
    const { state, view } = setup(`/chat/${conversationId}`);
    await act(async () =>
      view.result.current.send({
        ...inChat,
        message: null,
        retryOfTurnId: turnId,
      }),
    );
    expect(state(conversationId).outgoing).toBeNull();
    await act(async () => view.result.current.send(inChat));
    expect(state(conversationId).outgoing).toBeNull();
  });

  it("does not move a chat that already has an address", async () => {
    postTurn.mockImplementation(async ({ onTurn }) => {
      onTurn(turn());
      return { kind: "finished", turn: turn("succeeded") };
    });
    const { navigate, view } = setup(`/chat/${conversationId}`);

    await act(async () => view.result.current.send(inChat));

    expect(navigate.moveTo).not.toHaveBeenCalled();
  });

  it("marks the chat read and refreshes when the Member watched the turn finish", async () => {
    postTurn.mockResolvedValue({ kind: "finished", turn: turn("succeeded") });
    const { markViewed, navigate, view } = setup(`/chat/${conversationId}`);

    await act(async () => view.result.current.send(inChat));

    expect(markViewed).toHaveBeenCalledExactlyOnceWith(conversationId);
    expect(navigate.refresh).toHaveBeenCalledOnce();
    expect(markViewed.mock.invocationCallOrder[0]!).toBeLessThan(
      navigate.refresh.mock.invocationCallOrder[0]!,
    );
  });

  it("leaves the chat unread when the Member is no longer looking at it", async () => {
    postTurn.mockResolvedValue({ kind: "finished", turn: turn("succeeded") });
    const { markViewed, navigate, view } = setup("/chat");

    await act(async () => view.result.current.send(inChat));

    expect(markViewed).not.toHaveBeenCalled();
    expect(navigate.refresh).toHaveBeenCalledOnce();
  });

  it("still refreshes when marking the chat read fails", async () => {
    postTurn.mockResolvedValue({ kind: "finished", turn: turn("failed") });
    const { markViewed, navigate, view } = setup(`/chat/${conversationId}`);
    markViewed.mockRejectedValue(new Error("down"));

    await act(async () => view.result.current.send(inChat));

    expect(navigate.refresh).toHaveBeenCalledOnce();
  });

  it("drops the live view and refreshes when the stream ends before the turn did", async () => {
    postTurn.mockImplementation(async ({ onTurn }) => {
      onTurn(turn());
      return { kind: "finished", turn: turn() };
    });
    const { markViewed, navigate, state, view } = setup(
      `/chat/${conversationId}`,
    );

    await act(async () => view.result.current.send(inChat));

    expect(state(conversationId).live).toBeNull();
    expect(navigate.refresh).toHaveBeenCalledOnce();
    expect(markViewed).not.toHaveBeenCalled();
  });

  describe("turns in several conversations", () => {
    it("runs a second chat's turn while the first one streams", async () => {
      const handles = openRequest();
      const { state, view } = setup(`/chat/${otherId}`);
      let first: Promise<void> = Promise.resolve();
      let second: Promise<void> = Promise.resolve();
      act(() => {
        first = view.result.current.send(inChat);
      });
      act(() => handles[0]!.show(turn()));
      act(() => {
        second = view.result.current.send(inOther);
      });
      await waitFor(() => expect(postTurn).toHaveBeenCalledTimes(2));
      act(() => handles[1]!.show(otherTurn()));

      expect(state(conversationId).live?.turnId).toBe(turnId);
      expect(state(otherId).live?.turnId).toBe(otherTurnId);
      expect(bodyOf(1).conversationId).toBe(otherId);
      expect(bodyOf(1).idempotencyKey).not.toBe(bodyOf(0).idempotencyKey);
      await act(async () => {
        handles[0]!.finish({ kind: "finished", turn: turn("succeeded") });
        handles[1]!.finish({ kind: "finished", turn: otherTurn("succeeded") });
        await Promise.all([first, second]);
      });
    });

    it("sends a second request in the same chat only once, and gives the words back", async () => {
      const handles = openRequest();
      const { view } = setup(`/chat/${conversationId}`);
      const onNotStarted = vi.fn();
      let first: Promise<void> = Promise.resolve();
      act(() => {
        first = view.result.current.send(inChat);
      });
      await act(async () => view.result.current.send(inChat, { onNotStarted }));
      expect(postTurn).toHaveBeenCalledOnce();
      expect(onNotStarted).toHaveBeenCalledOnce();
      await act(async () => {
        handles[0]!.finish({ kind: "finished", turn: turn("succeeded") });
        await first;
      });
    });

    it("keeps a refusal in the conversation it belongs to", async () => {
      postTurn.mockResolvedValue({
        code: "member_rate_limited",
        conversationId: null,
        kind: "refused",
      });
      const { state, view } = setup(`/chat/${conversationId}`);
      await act(async () => view.result.current.send(inChat));
      expect(state(conversationId).notice).toBe("member_rate_limited");
      expect(state(otherId).notice).toBeNull();
      expect(state(null).notice).toBeNull();
    });

    it("clears a notice for one conversation only", async () => {
      postTurn.mockResolvedValue({
        code: "turn_in_progress",
        conversationId: null,
        kind: "refused",
      });
      const { state, view } = setup();
      await act(async () => view.result.current.send(inChat));
      await act(async () => view.result.current.send(inOther));
      act(() => view.result.current.clearNotice(conversationId));
      expect(state(conversationId).notice).toBeNull();
      expect(state(otherId).notice).toBe("turn_in_progress");
    });
  });

  describe("giving the words back", () => {
    it.each([
      [
        "a refusal",
        { code: "turn_in_progress", conversationId: null, kind: "refused" },
      ],
      ["no answer", { kind: "unavailable" }],
      [
        "an unavailable answer",
        { code: "unavailable", conversationId: null, kind: "refused" },
      ],
      ["an aborted request", { kind: "aborted" }],
      ["a stream with no turn", { kind: "finished", turn: null }],
    ] as const)("calls onNotStarted after %s", async (_name, result) => {
      postTurn.mockResolvedValue(result);
      const onNotStarted = vi.fn();
      const { view } = setup(`/chat/${conversationId}`);
      await act(async () => view.result.current.send(inChat, { onNotStarted }));
      expect(onNotStarted).toHaveBeenCalledOnce();
    });

    it("calls onNotStarted for an unauthenticated or forbidden refusal too", async () => {
      for (const code of ["unauthenticated", "actor_forbidden"] as const) {
        postTurn.mockResolvedValue({
          code,
          conversationId: null,
          kind: "refused",
        });
        const onNotStarted = vi.fn();
        const { view } = setup();
        await act(async () =>
          view.result.current.send(inChat, { onNotStarted }),
        );
        expect(onNotStarted).toHaveBeenCalledOnce();
      }
    });

    it("does not call onNotStarted once the turn started, or for a replay", async () => {
      const onNotStarted = vi.fn();
      postTurn.mockImplementation(async ({ onTurn }) => {
        onTurn(turn());
        return { kind: "aborted" };
      });
      const { view } = setup(`/chat/${conversationId}`);
      await act(async () => view.result.current.send(inChat, { onNotStarted }));
      postTurn.mockResolvedValue({
        code: "replayed",
        conversationId,
        kind: "refused",
      });
      await act(async () => view.result.current.send(inChat, { onNotStarted }));
      postTurn.mockResolvedValue({ kind: "finished", turn: turn("succeeded") });
      await act(async () => view.result.current.send(inChat, { onNotStarted }));
      expect(onNotStarted).not.toHaveBeenCalled();
    });
  });

  describe("refusals", () => {
    it.each([
      "turn_in_progress",
      "member_rate_limited",
      "member_turn_limit",
      "conversation_archived",
      "prompt_unavailable",
      "configuration_unavailable",
      "not_found",
      "focus_not_found",
      "retry_not_allowed",
      "payload_too_large",
      "invalid_request",
    ] as const)("shows %s in the composer", async (code) => {
      postTurn.mockResolvedValue({
        code,
        conversationId: null,
        kind: "refused",
      });
      const { navigate, state, view } = setup();

      await act(async () => view.result.current.send(home));

      expect(state(null).notice).toBe(code);
      expect(navigate.push).not.toHaveBeenCalled();
      expect(state(null).pending).toBe(false);
    });

    it("clears the notice on request", async () => {
      postTurn.mockResolvedValueOnce({
        code: "turn_in_progress",
        conversationId: null,
        kind: "refused",
      });
      const { state, view } = setup();
      await act(async () => view.result.current.send(home));
      expect(state(null).notice).toBe("turn_in_progress");

      act(() => view.result.current.clearNotice(null));
      expect(state(null).notice).toBeNull();
    });

    it("sends an unauthenticated Member to sign in and a forbidden one away", async () => {
      for (const [code, path] of [
        ["unauthenticated", "/login"],
        ["actor_forbidden", "/not-authorized"],
      ] as const) {
        postTurn.mockResolvedValue({
          code,
          conversationId: null,
          kind: "refused",
        });
        const { navigate, state, view } = setup();
        await act(async () => view.result.current.send(home));
        expect(navigate.push).toHaveBeenCalledExactlyOnceWith(path);
        expect(state(null).notice).toBeNull();
      }
    });

    it("opens the chat a replayed message already started, and refreshes", async () => {
      postTurn.mockResolvedValue({
        code: "replayed",
        conversationId,
        kind: "refused",
      });
      const { navigate, state, view } = setup("/chat");
      await act(async () => view.result.current.send(home));
      expect(navigate.moveTo).toHaveBeenCalledExactlyOnceWith(
        `/chat/${conversationId}`,
      );
      expect(navigate.refresh).toHaveBeenCalledOnce();
      expect(state(null).notice).toBeNull();
    });

    it("only refreshes a replay inside an open chat", async () => {
      postTurn.mockResolvedValue({
        code: "replayed",
        conversationId,
        kind: "refused",
      });
      const { navigate, view } = setup(`/chat/${conversationId}`);
      await act(async () => view.result.current.send(inChat));
      expect(navigate.moveTo).not.toHaveBeenCalled();
      expect(navigate.refresh).toHaveBeenCalledOnce();
    });
  });

  describe("the idempotency key", () => {
    it("is reused when the same request is sent again after no answer", async () => {
      postTurn.mockResolvedValueOnce({ kind: "unavailable" });
      postTurn.mockResolvedValueOnce({
        code: "unavailable",
        conversationId: null,
        kind: "refused",
      });
      postTurn.mockResolvedValueOnce({
        kind: "finished",
        turn: turn("succeeded"),
      });
      const { state, view } = setup(`/chat/${conversationId}`);

      await act(async () => view.result.current.send(inChat));
      expect(state(conversationId).notice).toBe("unavailable");
      await act(async () => view.result.current.send(inChat));
      await act(async () => view.result.current.send(inChat));

      expect(bodyOf(1).idempotencyKey).toBe(bodyOf(0).idempotencyKey);
      expect(bodyOf(2).idempotencyKey).toBe(bodyOf(0).idempotencyKey);
    });

    it("is new for another message and after a turn was answered", async () => {
      postTurn.mockResolvedValue({ kind: "finished", turn: turn("succeeded") });
      const { view } = setup(`/chat/${conversationId}`);

      await act(async () => view.result.current.send(inChat));
      await act(async () => view.result.current.send(inChat));
      await act(async () =>
        view.result.current.send({ ...inChat, message: "Other" }),
      );

      const keys = [0, 1, 2].map((call) => bodyOf(call).idempotencyKey);
      expect(new Set(keys).size).toBe(3);
    });

    it("is new after a decisive refusal", async () => {
      postTurn.mockResolvedValue({
        code: "turn_in_progress",
        conversationId: null,
        kind: "refused",
      });
      const { view } = setup(`/chat/${conversationId}`);
      await act(async () => view.result.current.send(inChat));
      await act(async () => view.result.current.send(inChat));
      expect(bodyOf(1).idempotencyKey).not.toBe(bodyOf(0).idempotencyKey);
    });

    it("is spent once a turn has started, so the same words after Stop are a new message", async () => {
      const handles = openRequest();
      const { stop, view } = setup(`/chat/${conversationId}`);
      let sending: Promise<void> = Promise.resolve();
      act(() => {
        sending = view.result.current.send(inChat);
      });
      act(() => handles[0]!.show(turn()));
      await act(async () => view.result.current.stop(conversationId, turnId));
      expect(stop).toHaveBeenCalledOnce();
      await act(async () => {
        handles[0]!.finish({ kind: "aborted" });
        await sending;
      });

      act(() => {
        void view.result.current.send(inChat);
      });
      await waitFor(() => expect(postTurn).toHaveBeenCalledTimes(2));
      expect(bodyOf(1).idempotencyKey).not.toBe(bodyOf(0).idempotencyKey);
    });
  });

  describe("stop", () => {
    it("stops the turn, aborts its read, marks the live turn stopped and refreshes", async () => {
      const handles = openRequest();
      const { navigate, state, stop, view } = setup(`/chat/${conversationId}`);
      let sending: Promise<void> = Promise.resolve();
      act(() => {
        sending = view.result.current.send(inChat);
      });
      act(() => handles[0]!.show(turn()));

      await act(async () => view.result.current.stop(conversationId, turnId));

      expect(stop).toHaveBeenCalledExactlyOnceWith(turnId);
      expect(handles[0]!.signal.aborted).toBe(true);
      expect(state(conversationId).live).toMatchObject({ status: "cancelled" });
      expect(navigate.refresh).toHaveBeenCalledOnce();
      await act(async () => {
        handles[0]!.finish({ kind: "aborted" });
        await sending;
      });
      expect(state(conversationId).notice).toBeNull();
    });

    it("leaves another chat's stream alone when it stops a turn that is not streaming here", async () => {
      const handles = openRequest();
      const { navigate, state, stop, view } = setup(`/chat/${otherId}`);
      let sending: Promise<void> = Promise.resolve();
      act(() => {
        sending = view.result.current.send(inChat);
      });
      act(() => handles[0]!.show(turn()));

      // A saved turn of another chat, not read by this tab.
      await act(async () => view.result.current.stop(otherId, otherTurnId));

      expect(stop).toHaveBeenCalledExactlyOnceWith(otherTurnId);
      expect(handles[0]!.signal.aborted).toBe(false);
      expect(state(conversationId).live).toMatchObject({ status: "running" });
      expect(navigate.refresh).toHaveBeenCalledOnce();
      await act(async () => {
        handles[0]!.finish({ kind: "finished", turn: turn("succeeded") });
        await sending;
      });
    });

    it("stops one of two streams without touching the other", async () => {
      const handles = openRequest();
      const { state, view } = setup(`/chat/${conversationId}`);
      let first: Promise<void> = Promise.resolve();
      let second: Promise<void> = Promise.resolve();
      act(() => {
        first = view.result.current.send(inChat);
      });
      act(() => handles[0]!.show(turn()));
      act(() => {
        second = view.result.current.send(inOther);
      });
      await waitFor(() => expect(handles).toHaveLength(2));
      act(() => handles[1]!.show(otherTurn()));

      await act(async () => view.result.current.stop(otherId, otherTurnId));

      expect(handles[1]!.signal.aborted).toBe(true);
      expect(handles[0]!.signal.aborted).toBe(false);
      expect(state(otherId).live).toMatchObject({ status: "cancelled" });
      expect(state(conversationId).live).toMatchObject({ status: "running" });
      await act(async () => {
        handles[0]!.finish({ kind: "finished", turn: turn("succeeded") });
        handles[1]!.finish({ kind: "aborted" });
        await Promise.all([first, second]);
      });
    });

    it("only refreshes when the turn had already finished", async () => {
      const handles = openRequest();
      const { navigate, state, stop, view } = setup(`/chat/${conversationId}`);
      act(() => {
        void view.result.current.send(inChat);
      });
      act(() => handles[0]!.show(turn()));
      stop.mockResolvedValue("settled" as never);

      await act(async () => view.result.current.stop(conversationId, turnId));

      expect(handles[0]!.signal.aborted).toBe(false);
      expect(state(conversationId).live).toMatchObject({ status: "running" });
      expect(navigate.refresh).toHaveBeenCalledOnce();
    });

    it.each(["failed", "throws"])(
      "keeps running and says so when stopping %s",
      async (how) => {
        const { navigate, state, stop, view } = setup(
          `/chat/${conversationId}`,
        );
        if (how === "failed") stop.mockResolvedValue("failed" as never);
        else stop.mockRejectedValue(new Error("down"));

        await act(async () => view.result.current.stop(conversationId, turnId));

        expect(state(conversationId).notice).toBe("stop_failed");
        expect(navigate.refresh).not.toHaveBeenCalled();
      },
    );
  });

  it("drops the live view of a turn once it is saved, and only that turn", async () => {
    postTurn.mockImplementation(async ({ onTurn }) => {
      onTurn(turn());
      return { kind: "aborted" };
    });
    const { state, view } = setup(`/chat/${conversationId}`);
    await act(async () => view.result.current.send(inChat));
    expect(state(conversationId).live).not.toBeNull();

    act(() =>
      view.result.current.dismiss("00000000-0000-4000-8000-000000000999"),
    );
    expect(state(conversationId).live).not.toBeNull();
    act(() => view.result.current.dismiss(turnId));
    expect(state(conversationId).live).toBeNull();
  });

  it("aborts every read when the chat is left", async () => {
    const handles = openRequest();
    const { view } = setup(`/chat/${conversationId}`);
    act(() => {
      void view.result.current.send(inChat);
    });
    act(() => {
      void view.result.current.send(inOther);
    });
    await waitFor(() => expect(handles).toHaveLength(2));
    view.unmount();
    expect(handles.map((handle) => handle.signal.aborted)).toEqual([
      true,
      true,
    ]);
  });
});
