import { describe, expect, it } from "vitest";

import type { AgentConversationToolCallItem } from "@provena/application";

import {
  chatFixtureIds as ids,
  conversationFocusFixture,
  memberIdentityFixture,
  sourcingRunProposalFixture,
} from "./chat-fixtures";
import { toChatToolCall } from "./stored-tool-call";

const callId = "00000000-0000-4000-8000-000000000f01";

function stored(
  overrides: Partial<AgentConversationToolCallItem>,
): AgentConversationToolCallItem {
  return {
    completedAt: new Date("2026-11-13T10:00:01Z"),
    id: callId,
    kind: "tool_call",
    ordinal: 2,
    outcomeReason: null,
    personalData: "none",
    result: null,
    resultKind: null,
    startedAt: new Date("2026-11-13T10:00:00Z"),
    status: "ok",
    tier: "read",
    toolName: "whoami",
    toolVersion: 1,
    turnId: ids.member,
    ...overrides,
  };
}

describe("toChatToolCall", () => {
  it("reads a settled result against its kind", () => {
    expect(
      toChatToolCall(
        stored({
          result: {
            data: memberIdentityFixture,
            replayed: false,
            status: "ok",
          },
          resultKind: "member_identity",
        }),
      ),
    ).toEqual({
      kind: "member_identity",
      state: { data: memberIdentityFixture, replayed: false, status: "ok" },
      toolCallId: callId,
    });
  });

  it("reads a stored proposal with the id its card reads its state by", () => {
    const proposalId = "00000000-0000-4000-8000-000000000e01";
    expect(
      toChatToolCall(
        stored({
          result: {
            data: sourcingRunProposalFixture,
            proposalId,
            status: "proposed",
          },
          resultKind: "sourcing_run_proposal",
          status: "proposed",
          tier: "spend",
          toolName: "sourcing_run_search",
        }),
      ),
    ).toEqual({
      kind: "sourcing_run_proposal",
      state: {
        data: sourcingRunProposalFixture,
        proposalId,
        status: "proposed",
      },
      toolCallId: callId,
    });
  });

  it("reads a proposal call that was cancelled before it settled by its tool", () => {
    expect(
      toChatToolCall(
        stored({
          result: null,
          resultKind: null,
          status: "cancelled",
          tier: "spend",
          toolName: "sourcing_run_search",
        }),
      ),
    ).toEqual({
      kind: "sourcing_run_proposal",
      state: { status: "cancelled" },
      toolCallId: callId,
    });
  });

  it("reads a refusal, a conflict and an outage from their envelopes", () => {
    for (const [status, result] of [
      ["refused", { code: "not_found", reason: "x", status: "refused" }],
      [
        "unavailable",
        { reason: "tool_failed", retryable: false, status: "unavailable" },
      ],
    ] as const) {
      expect(
        toChatToolCall(stored({ result, resultKind: "role_detail", status }))
          ?.state.status,
      ).toBe(status);
    }
  });

  it("names a running call by its tool when it has no kind yet", () => {
    expect(
      toChatToolCall(
        stored({
          completedAt: null,
          status: "running",
          toolName: "focus_set",
        }),
      ),
    ).toEqual({
      kind: "conversation_focus",
      state: { status: "running" },
      toolCallId: callId,
    });
  });

  it("maps a call stopped before it settled to cancelled", () => {
    expect(
      toChatToolCall(stored({ status: "cancelled", toolName: "roles_list" })),
    ).toEqual({
      kind: "role_list",
      state: { status: "cancelled" },
      toolCallId: callId,
    });
  });

  it("prefers the kind stored with the result", () => {
    expect(
      toChatToolCall(
        stored({
          result: {
            data: conversationFocusFixture,
            replayed: false,
            status: "ok",
          },
          resultKind: "conversation_focus",
          toolName: "focus_set",
        }),
      )?.kind,
    ).toBe("conversation_focus");
  });

  it.each([
    [
      "a tool this build does not know, still running",
      { status: "running", toolName: "sourcing_run" },
    ],
    [
      "a stored kind this build does not know",
      {
        resultKind: "sourcing_run",
        result: { data: {}, replayed: false, status: "ok" },
      },
    ],
    [
      "a settled call with no result",
      { result: null, resultKind: "member_identity" },
    ],
    [
      "data that fails its schema",
      {
        result: { data: { nope: 1 }, replayed: false, status: "ok" },
        resultKind: "member_identity",
      },
    ],
    [
      "an envelope that disagrees with the stored status",
      {
        result: { code: "not_found", reason: "x", status: "refused" },
        resultKind: "member_identity",
        status: "ok",
      },
    ],
  ] as const)("gives null for %s", (_name, overrides) => {
    expect(
      toChatToolCall(
        stored(overrides as Partial<AgentConversationToolCallItem>),
      ),
    ).toBeNull();
  });
});
