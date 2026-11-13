import { act, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  markConversationViewedAction: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
  stopAgentTurnAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat/00000000-0000-4000-8000-000000000201",
  useRouter: () => ({
    push: mocks.push,
    refresh: mocks.refresh,
    replace: mocks.replace,
  }),
}));
vi.mock("@/features/chat/conversation-actions", () => ({
  markConversationViewedAction: mocks.markConversationViewedAction,
}));
vi.mock("./stop-agent-turn-actions", () => ({
  stopAgentTurnAction: mocks.stopAgentTurnAction,
}));

import { ChatRuntimeProvider, useChatRuntime } from "./chat-runtime-provider";

const turnId = "00000000-0000-4000-8000-000000000101";
const conversationId = "00000000-0000-4000-8000-000000000201";

function wrapper({ children }: { children: ReactNode }) {
  return <ChatRuntimeProvider>{children}</ChatRuntimeProvider>;
}

describe("ChatRuntimeProvider", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("gives the controller to every chat component and refuses use outside it", () => {
    const { result } = renderHook(() => useChatRuntime(), { wrapper });
    expect(result.current.forConversation(null)).toEqual({
      live: null,
      notice: null,
      outgoing: null,
      pending: false,
    });
    expect(() => renderHook(() => useChatRuntime())).toThrow(
      "useChatRuntime must be used within a ChatRuntimeProvider.",
    );
  });

  it.each(["stopped", "settled"] as const)(
    "stops a turn through the Stop action with the turn id (%s)",
    async (status) => {
      mocks.stopAgentTurnAction.mockResolvedValue({ status });
      const { result } = renderHook(() => useChatRuntime(), { wrapper });

      await act(async () => result.current.stop(conversationId, turnId));

      const form = mocks.stopAgentTurnAction.mock.calls[0]![0] as FormData;
      expect(Array.from(form.keys())).toEqual(["turnId"]);
      expect(form.get("turnId")).toBe(turnId);
      expect(result.current.forConversation(conversationId).notice).toBeNull();
      expect(mocks.refresh).toHaveBeenCalledOnce();
    },
  );

  it("reports a Stop the action could not do", async () => {
    mocks.stopAgentTurnAction.mockResolvedValue({
      code: "unavailable",
      status: "error",
    });
    const { result } = renderHook(() => useChatRuntime(), { wrapper });

    await act(async () => result.current.stop(conversationId, turnId));

    expect(result.current.forConversation(conversationId).notice).toBe(
      "stop_failed",
    );
  });

  it("marks a watched chat read through the viewed action, with only its id", async () => {
    const turnBody = new TextEncoder().encode(
      [
        { messageId: turnId, type: "start" },
        {
          data: { conversationId, sequence: 1, status: "running", turnId },
          id: turnId,
          type: "data-agent-turn",
        },
        {
          data: {
            conversationId,
            errorCode: null,
            sequence: 1,
            status: "succeeded",
            turnId,
          },
          id: turnId,
          type: "data-agent-turn",
        },
        { type: "finish" },
      ]
        .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
        .join("") + "data: [DONE]\n\n",
    );
    const fetchStub = vi.fn(
      async () => new Response(turnBody, { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchStub);
    mocks.markConversationViewedAction.mockResolvedValue({ status: "success" });
    const { result } = renderHook(() => useChatRuntime(), { wrapper });

    await act(async () =>
      result.current.send({
        conversationId,
        focus: null,
        message: "Hello",
        retryOfTurnId: null,
      }),
    );

    const form = mocks.markConversationViewedAction.mock
      .calls[0]![0] as FormData;
    expect(Array.from(form.keys())).toEqual(["conversationId"]);
    expect(form.get("conversationId")).toBe(conversationId);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it("renders its children", () => {
    const view = render(
      <ChatRuntimeProvider>
        <p>inside</p>
      </ChatRuntimeProvider>,
    );
    expect(view.getByText("inside")).toBeVisible();
  });
});
