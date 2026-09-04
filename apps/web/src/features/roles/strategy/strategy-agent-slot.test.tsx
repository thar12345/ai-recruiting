import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  loadData: vi.fn(),
  loadOlder: vi.fn(),
  notFound: vi.fn(),
  panel: vi.fn(),
  randomUUID: vi.fn(),
  reject: vi.fn(),
  retry: vi.fn(),
  submit: vi.fn(),
}));

vi.mock("node:crypto", () => ({
  default: { randomUUID: mocks.randomUUID },
  randomUUID: mocks.randomUUID,
}));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/features/roles/strategy/strategy-agent-actions", () => ({
  confirmStrategyChangeProposalAction: mocks.confirm,
  loadOlderStrategyAgentMessagesAction: mocks.loadOlder,
  rejectStrategyChangeProposalAction: mocks.reject,
  retryStrategyAgentTurnAction: mocks.retry,
  submitStrategyAgentMessageAction: mocks.submit,
}));
vi.mock("@/features/roles/strategy/strategy-agent-data", () => ({
  loadStrategyAgentData: mocks.loadData,
}));
vi.mock("@/features/roles/strategy/strategy-agent-panel", () => ({
  StrategyAgentPanel: (props: unknown) => {
    mocks.panel(props);
    return <div>agent panel</div>;
  },
}));
vi.mock("@/features/roles/strategy/sourcing-boundaries", () => ({
  SourcingLoadFailure: (
    props: Readonly<{ correlationId: string; kind: string }>,
  ) => <div>{`${props.kind}:${props.correlationId}`}</div>,
}));

import { StrategyAgentSlot } from "./strategy-agent-slot";

const roleId = "11111111-1111-4111-8111-111111111111";
const pendingProposalId = "22222222-2222-4222-8222-222222222222";
const resolvedProposalId = "33333333-3333-4333-8333-333333333333";
const conversation = Object.freeze({
  messages: Object.freeze([
    Object.freeze({
      proposal: Object.freeze({ id: pendingProposalId, status: "pending" }),
    }),
    Object.freeze({
      proposal: Object.freeze({ id: resolvedProposalId, status: "rejected" }),
    }),
    Object.freeze({ proposal: null }),
  ]),
});

describe("StrategyAgentSlot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    let counter = 0;
    mocks.randomUUID.mockImplementation(
      () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
    );
    mocks.notFound.mockImplementation(() => {
      throw new Error("not-found");
    });
  });

  it("binds protected data, actions, and keys only for pending proposals", async () => {
    mocks.loadData.mockResolvedValueOnce({
      conversation,
      status: "ready",
    });
    render(await StrategyAgentSlot({ roleId }));

    expect(screen.getByText("agent panel")).toBeVisible();
    expect(mocks.loadData).toHaveBeenCalledWith(roleId);
    expect(mocks.panel).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmAction: mocks.confirm,
        conversation,
        loadOlderAction: mocks.loadOlder,
        rejectAction: mocks.reject,
        retryAction: mocks.retry,
        submitAction: mocks.submit,
      }),
    );
    const props = mocks.panel.mock.calls[0]?.[0] as {
      actionKeys: {
        proposal: Record<string, unknown>;
        retry: string;
        submit: string;
      };
    };
    expect(Object.keys(props.actionKeys.proposal)).toEqual([pendingProposalId]);
    expect(props.actionKeys.proposal[resolvedProposalId]).toBeUndefined();
    expect(props.actionKeys.retry).toMatch(/^[0-9a-f-]{36}$/u);
    expect(props.actionKeys.submit).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it("contains a conversation transport failure in the agent seam", async () => {
    mocks.loadData.mockResolvedValueOnce({
      correlationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      status: "unavailable",
    });
    render(await StrategyAgentSlot({ roleId }));
    expect(
      screen.getByText("agent:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
    ).toBeVisible();
    expect(mocks.panel).not.toHaveBeenCalled();
  });

  it("passes the protected prompt-unavailable state through without enabling a fallback", async () => {
    const promptUnavailableConversation = Object.freeze({
      ...conversation,
      submitEligible: false,
      unavailableReason: "prompt_unavailable",
    });
    mocks.loadData.mockResolvedValueOnce({
      conversation: promptUnavailableConversation,
      status: "ready",
    });
    render(await StrategyAgentSlot({ roleId }));

    expect(mocks.panel).toHaveBeenCalledWith(
      expect.objectContaining({ conversation: promptUnavailableConversation }),
    );
    expect(screen.getByText("agent panel")).toBeVisible();
  });

  it("does not issue proposal controls for an inactive Role", async () => {
    const inactiveConversation = Object.freeze({
      ...conversation,
      submitEligible: false,
      unavailableReason: "inactive",
    });
    mocks.loadData.mockResolvedValueOnce({
      conversation: inactiveConversation,
      status: "ready",
    });
    render(await StrategyAgentSlot({ roleId }));

    const props = mocks.panel.mock.calls[0]?.[0] as {
      actionKeys: { proposal: Record<string, unknown> };
    };
    expect(props.actionKeys.proposal).toEqual({});
    expect(mocks.randomUUID).toHaveBeenCalledTimes(2);
  });

  it("uses the existing not-found boundary for an inaccessible Role", async () => {
    mocks.loadData.mockResolvedValueOnce({ status: "not_found" });
    await expect(StrategyAgentSlot({ roleId })).rejects.toThrow("not-found");
    expect(mocks.notFound).toHaveBeenCalledOnce();
  });
});
