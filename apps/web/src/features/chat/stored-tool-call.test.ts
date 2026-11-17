import { describe, expect, it } from "vitest";

import type { AgentConversationToolCallItem } from "@provena/application";

import {
  companyListFixture,
  conflictFixture,
  conversationFocusFixture,
  roleDetailCompleteFixture,
  sourcingRunProposalFixture,
  sourcingSearchProposalFixture,
  sourcingSearchProposalLegacyFixture,
} from "@/features/chat/chat-fixtures";

import { toChatToolCall } from "./stored-tool-call";

const callId = "00000000-0000-4000-8000-000000000f01";
const person = "00000000-0000-4000-8000-0000000000a1";
const otherPerson = "00000000-0000-4000-8000-0000000000a2";
const at = new Date("2026-11-13T09:00:00Z");

function stored(
  overrides: Partial<{
    -readonly [
      K in keyof AgentConversationToolCallItem
    ]: AgentConversationToolCallItem[K];
  }> = {},
): AgentConversationToolCallItem {
  return {
    checkedPersonIds: [],
    completedAt: at,
    id: callId,
    kind: "tool_call",
    ordinal: 3,
    outcomeReason: null,
    personalData: "none",
    redactedAt: null,
    result: { data: companyListFixture, replayed: false, status: "ok" },
    resultKind: "company_list",
    startedAt: at,
    status: "ok",
    suppressedPersonIds: [],
    tier: "read",
    toolName: "companies_search",
    toolVersion: 1,
    turnId: "00000000-0000-4000-8000-000000000f02",
    ...overrides,
  };
}

describe("toChatToolCall", () => {
  it("maps a finished call to its typed result and carries the call id", () => {
    expect(toChatToolCall(stored())).toEqual({
      checkedPersonIds: [],
      kind: "company_list",
      state: { data: companyListFixture, replayed: false, status: "ok" },
      suppressedPersonIds: [],
      toolCallId: callId,
    });
  });

  it("maps a proposed call", () => {
    const proposalId = "00000000-0000-4000-8000-000000000e01";
    expect(
      toChatToolCall(
        stored({
          result: {
            data: roleDetailCompleteFixture,
            proposalId,
            status: "proposed",
          },
          resultKind: "role_detail",
          status: "proposed",
        }),
      )?.state,
    ).toEqual({
      data: roleDetailCompleteFixture,
      proposalId,
      status: "proposed",
    });
  });

  it("maps a conflict, a refusal and an unavailable result", () => {
    expect(
      toChatToolCall(
        stored({
          result: {
            reason: "stale_version",
            resource: conflictFixture,
            status: "conflict",
          },
          status: "conflict",
        }),
      )?.state,
    ).toEqual({
      reason: "stale_version",
      resource: conflictFixture,
      status: "conflict",
    });
    expect(
      toChatToolCall(
        stored({
          result: {
            code: "suppressed",
            reason: "suppressed",
            status: "refused",
          },
          status: "refused",
        }),
      )?.state,
    ).toEqual({ code: "suppressed", reason: "suppressed", status: "refused" });
    expect(
      toChatToolCall(
        stored({
          result: {
            reason: "database_unavailable",
            retryable: true,
            status: "unavailable",
          },
          status: "unavailable",
        }),
      )?.state,
    ).toEqual({
      reason: "database_unavailable",
      retryable: true,
      status: "unavailable",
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
      checkedPersonIds: [],
      kind: "sourcing_run_proposal",
      state: {
        data: sourcingRunProposalFixture,
        proposalId,
        status: "proposed",
      },
      suppressedPersonIds: [],
      toolCallId: callId,
    });
  });

  it.each([
    ["with its prompt", sourcingSearchProposalFixture],
    [
      "stored before it carried a prompt, with its brief and search lines",
      sourcingSearchProposalLegacyFixture,
    ],
  ])("reads a stored search proposal %s", (_name, data) => {
    const proposalId = "00000000-0000-4000-8000-000000000e01";
    expect(
      toChatToolCall(
        stored({
          result: { data, proposalId, status: "proposed" },
          resultKind: "sourcing_search_proposal",
          status: "proposed",
          tier: "spend",
          toolName: "sourcing_propose_search",
        }),
      ),
    ).toMatchObject({
      kind: "sourcing_search_proposal",
      state: { data, proposalId, status: "proposed" },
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
          toolName: "sourcing_propose_search",
        }),
      ),
    ).toMatchObject({
      kind: "sourcing_search_proposal",
      state: { status: "cancelled" },
    });
  });

  it("cannot name an unsettled call of the tool this one replaced, which has no result kind", () => {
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
    ).toBeNull();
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

  it("keeps a running and a cancelled call in their own states, named by their tool", () => {
    // A call that never settled has no result kind in the database.
    expect(
      toChatToolCall(
        stored({
          completedAt: null,
          result: null,
          resultKind: null,
          status: "running",
        }),
      ),
    ).toMatchObject({ kind: "company_list", state: { status: "running" } });
    expect(
      toChatToolCall(
        stored({ result: null, resultKind: null, status: "cancelled" }),
      ),
    ).toMatchObject({ kind: "company_list", state: { status: "cancelled" } });
    expect(
      toChatToolCall(
        stored({
          completedAt: null,
          result: null,
          resultKind: null,
          status: "running",
          toolName: "roles_get",
        }),
      ),
    ).toMatchObject({ kind: "role_detail", state: { status: "running" } });
  });

  it("reads a redacted call as redacted, whatever its status, and never reads its payload", () => {
    for (const status of ["ok", "proposed", "running", "cancelled"] as const) {
      expect(
        toChatToolCall(
          stored({
            personalData: "candidate",
            redactedAt: at,
            result: null,
            status,
          }),
        )?.state,
      ).toEqual({ status: "redacted" });
    }
    // A call that never settled has no result kind, and redaction still wins.
    for (const status of ["running", "cancelled"] as const) {
      expect(
        toChatToolCall(
          stored({
            completedAt: null,
            personalData: "contact",
            redactedAt: at,
            result: null,
            resultKind: null,
            status,
          }),
        ),
      ).toMatchObject({ kind: "company_list", state: { status: "redacted" } });
    }
    // A payload that is not even valid does not matter once the call is redacted.
    expect(
      toChatToolCall(
        stored({
          personalData: "candidate",
          redactedAt: at,
          result: { garbage: true },
        }),
      )?.state,
    ).toEqual({ status: "redacted" });
  });

  it("passes the checked people and the suppression flags through exactly", () => {
    expect(
      toChatToolCall(
        stored({
          checkedPersonIds: [person, otherPerson],
          personalData: "candidate",
          suppressedPersonIds: [person],
        }),
      ),
    ).toMatchObject({
      checkedPersonIds: [person, otherPerson],
      suppressedPersonIds: [person],
    });
    expect(
      toChatToolCall(
        stored({
          personalData: "candidate",
          redactedAt: at,
          result: null,
          suppressedPersonIds: [],
        }),
      ),
    ).toMatchObject({ checkedPersonIds: [], suppressedPersonIds: [] });
  });

  it.each([
    [
      "a tool this build does not know, with no result kind",
      {
        completedAt: null,
        result: null,
        resultKind: null,
        status: "running",
        toolName: "people_search",
      },
    ],
    ["a result kind this build does not know", { resultKind: "people_list" }],
    ["no result on a finished call", { result: null }],
    [
      "data that fails its schema",
      {
        result: {
          data: { companies: [{ companyId: "not-a-guid" }] },
          replayed: false,
          status: "ok",
        },
      },
    ],
    [
      "data of another kind",
      {
        result: {
          data: roleDetailCompleteFixture,
          replayed: false,
          status: "ok",
        },
      },
    ],
    [
      "an envelope with an extra key",
      {
        result: {
          data: companyListFixture,
          extra: true,
          replayed: false,
          status: "ok",
        },
      },
    ],
    [
      "an envelope whose status is not the row's",
      {
        result: { code: "not_found", reason: "not_found", status: "refused" },
      },
    ],
    [
      "a refusal code this build does not know",
      {
        result: { code: "mystery", reason: "x", status: "refused" },
        status: "refused",
      },
    ],
    ["a result that is not an envelope", { result: "text" }],
  ] as const)("returns null for %s", (_name, overrides) => {
    expect(
      toChatToolCall(stored(overrides as Parameters<typeof stored>[0])),
    ).toBeNull();
  });
});
