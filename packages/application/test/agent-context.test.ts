import { describe, expect, it } from "vitest";

import {
  agentContextLimits,
  buildAgentTurnInput,
  untrustedToolResult,
  type AgentTurnContext,
  type AgentTurnContextHistoryTurn,
  type AgentTurnContextMessage,
  type AgentTurnContextToolCall,
  type BuildAgentTurnInputOptions,
} from "../src/index.ts";
import { emptyContext, id } from "./agent-turn-harness.ts";

const options: BuildAgentTurnInputOptions = {
  budgetTokens: agentContextLimits.budgetTokens,
  fullTurns: agentContextLimits.fullTurns,
  minimumTurns: agentContextLimits.minimumTurns,
  openGates: ["triage_inbox"],
  reloadableTools: new Set(["roles_list"]),
  today: new Date("2026-11-13T08:30:00.000Z"),
};

const stepMessage = (
  ordinal: number,
  stepIndex: number,
  value: string,
  providerState: AgentTurnContextMessage["providerState"] = null,
): AgentTurnContextMessage => ({
  author: "assistant",
  kind: "message",
  ordinal,
  providerState,
  status: "complete",
  stepIndex,
  text: value,
});

const toolCall = (
  ordinal: number,
  overrides: Partial<AgentTurnContextToolCall> = {},
): AgentTurnContextToolCall => ({
  input: { companyId: null },
  kind: "tool_call",
  modelResult: { roles: 2 },
  ordinal,
  outcomeReason: null,
  providerCallId: `call-${ordinal}`,
  resultKind: "role_list",
  status: "ok",
  toolName: "roles_list",
  ...overrides,
});

const turn = (
  sequence: number,
  overrides: Partial<AgentTurnContextHistoryTurn> = {},
): AgentTurnContextHistoryTurn => ({
  full: true,
  items: [
    stepMessage(sequence * 10 + 1, 0, "", { reasoning: sequence }),
    toolCall(sequence * 10 + 2),
    stepMessage(sequence * 10 + 3, 1, `Answer ${sequence}`, {
      reasoning: sequence + 100,
    }),
  ],
  memberText: `Question ${sequence}`,
  sequence,
  status: "succeeded",
  turnId: id(sequence),
  ...overrides,
});

const contextWith = (
  history: readonly AgentTurnContextHistoryTurn[],
): AgentTurnContext => emptyContext({ history });

const build = (
  history: readonly AgentTurnContextHistoryTurn[],
  overrides: Partial<BuildAgentTurnInputOptions> = {},
) => buildAgentTurnInput(contextWith(history), { ...options, ...overrides });

function messagesOf(
  result: ReturnType<typeof build>,
): ReturnType<typeof expectOk> {
  return expectOk(result);
}

function expectOk(result: ReturnType<typeof build>) {
  if (!result.ok) throw new Error("expected messages");
  return result.messages;
}

describe("buildAgentTurnInput", () => {
  it("starts with an untrusted context header and ends with the Member's words", () => {
    const messages = messagesOf(
      buildAgentTurnInput(
        emptyContext({
          conversation: {
            companyId: id(10),
            companyName: "Acme",
            id: id(5),
            roleId: id(11),
            roleTitle: "Engineer",
          },
        }),
        options,
      ),
    );
    expect(messages).toHaveLength(2);
    expect(JSON.parse((messages[0] as { text: string }).text)).toEqual({
      untrustedContext: {
        date: "2026-11-13",
        focus: {
          companyId: id(10),
          companyName: "Acme",
          roleId: id(11),
          roleTitle: "Engineer",
        },
        member: { displayName: "Member" },
        openGates: ["triage_inbox"],
      },
    });
    expect(messages[1]).toEqual({
      role: "user",
      text: "Which roles do I have?",
    });
  });

  it("tells the model what settled meanwhile in one wrapped message just before the Member's words", () => {
    const notes = [
      { ordinal: 4, text: `Job sourcing_run ${id(40)} settled: done.` },
      {
        ordinal: 9,
        text: `Proposed action ${id(41)} (sourcing_run_search) settled: executed.`,
      },
    ];
    const messages = messagesOf(
      buildAgentTurnInput(
        emptyContext({
          history: [turn(1)],
          systemNotes: notes,
        }),
        options,
      ),
    );
    expect(messages.at(-1)).toEqual({
      role: "user",
      text: "Which roles do I have?",
    });
    expect(JSON.parse((messages.at(-2) as { text: string }).text)).toEqual({
      untrustedContext: { systemNotes: notes.map((note) => note.text) },
    });
    // The history before the notes is the same with or without them.
    const without = messagesOf(
      buildAgentTurnInput(emptyContext({ history: [turn(1)] }), options),
    );
    expect(messages.slice(0, -2)).toEqual(without.slice(0, -1));
  });

  it("sends no notes message when nothing settled", () => {
    const messages = messagesOf(
      buildAgentTurnInput(emptyContext({ history: [turn(1)] }), options),
    );
    expect(
      messages.some((message) =>
        "text" in message ? message.text.includes("systemNotes") : false,
      ),
    ).toBe(false);
  });

  it("counts the notes against the budget", () => {
    const notes = Array.from({ length: 10 }, (_, index) => ({
      ordinal: index + 1,
      text: `Job sourcing_run ${id(50 + index)} settled: done.`,
    }));
    const bare = buildAgentTurnInput(emptyContext({ history: [] }), options);
    if (!bare.ok) throw new Error("expected the bare context to fit");
    const budgetTokens = Math.ceil(JSON.stringify(bare.messages).length / 4);
    expect(
      buildAgentTurnInput(emptyContext({ history: [] }), {
        ...options,
        budgetTokens,
      }).ok,
    ).toBe(true);
    expect(
      buildAgentTurnInput(emptyContext({ history: [], systemNotes: notes }), {
        ...options,
        budgetTokens,
      }),
    ).toEqual({ error: { code: "context_too_large" }, ok: false });
  });

  it("bounds names in the header so a long title cannot crowd the prompt", () => {
    const messages = messagesOf(
      buildAgentTurnInput(
        emptyContext({
          conversation: {
            companyId: id(10),
            companyName: "n".repeat(500),
            id: id(5),
            roleId: null,
            roleTitle: null,
          },
          member: { displayName: "d".repeat(500) },
        }),
        options,
      ),
    );
    const header = JSON.parse((messages[0] as { text: string }).text) as {
      untrustedContext: {
        focus: { companyName: string };
        member: { displayName: string };
      };
    };
    expect(header.untrustedContext.focus.companyName).toHaveLength(120);
    expect(header.untrustedContext.member.displayName).toHaveLength(80);
  });

  it("replays a finished turn in full, oldest first, with wrapped tool results and no provider state", () => {
    const messages = messagesOf(build([turn(2), turn(1)]));
    expect(messages.slice(1, -1)).toEqual([
      { role: "user", text: "Question 1" },
      {
        providerState: null,
        role: "assistant",
        text: "",
        toolCalls: [
          {
            callId: "call-12",
            input: { companyId: null },
            toolName: "roles_list",
          },
        ],
      },
      {
        results: [
          {
            callId: "call-12",
            output: { untrustedToolResult: { roles: 2 } },
            toolName: "roles_list",
          },
        ],
        role: "tool",
      },
      {
        providerState: null,
        role: "assistant",
        text: "Answer 1",
        toolCalls: [],
      },
      { role: "user", text: "Question 2" },
      expect.objectContaining({ role: "assistant" }),
      expect.objectContaining({ role: "tool" }),
      expect.objectContaining({ role: "assistant", text: "Answer 2" }),
    ]);
  });

  it("never replays an earlier turn's provider state and does not count it", () => {
    const heavy = { reasoning: "r".repeat(400_000) };
    const history = [
      turn(2, {
        items: [
          stepMessage(21, 0, "", heavy),
          toolCall(22),
          stepMessage(23, 1, "Answer 2", heavy),
        ],
      }),
    ];
    // 400,000 characters of state would be 100,000 tokens, over the budget.
    const result = build(history);
    const messages = expectOk(result);
    expect(JSON.stringify(messages)).not.toContain("rrrr");
    expect(messages.filter((message) => message.role === "assistant")).toEqual([
      expect.objectContaining({ providerState: null, text: "" }),
      expect.objectContaining({ providerState: null, text: "Answer 2" }),
    ]);
    expect(result.ok && result.fullTurns).toBe(1);
  });

  it("replays a refused call by its status and reason, never as data", () => {
    const messages = messagesOf(
      build([
        turn(1, {
          items: [
            stepMessage(11, 0, ""),
            toolCall(12, {
              modelResult: {
                code: "not_found",
                reason: "no_such_role",
                status: "refused",
              },
              outcomeReason: "no_such_role",
              status: "refused",
            }),
            stepMessage(13, 1, "I could not find it."),
          ],
        }),
      ]),
    );
    expect(messages[3]).toEqual({
      results: [
        {
          callId: "call-12",
          output: {
            untrustedToolResult: {
              code: "not_found",
              reason: "no_such_role",
              status: "refused",
            },
          },
          toolName: "roles_list",
        },
      ],
      role: "tool",
    });
  });

  it("replays a redacted result as redacted and a cancelled call by its reason", () => {
    const messages = messagesOf(
      build([
        turn(1, {
          items: [
            stepMessage(11, 0, ""),
            toolCall(12, { modelResult: null }),
            toolCall(13, {
              modelResult: null,
              outcomeReason: "turn_stopped",
              status: "cancelled",
            }),
            stepMessage(14, 1, "Done"),
          ],
        }),
      ]),
    );
    expect(messages[3]).toMatchObject({
      results: [
        { output: { untrustedToolResult: { status: "redacted" } } },
        {
          output: {
            untrustedToolResult: {
              reason: "turn_stopped",
              status: "cancelled",
            },
          },
        },
      ],
    });
  });

  it("replays a stopped turn as its words and the partial answer, with no state", () => {
    const messages = messagesOf(
      build([
        turn(1, {
          items: [
            {
              ...stepMessage(11, 0, "Partial ans", { reasoning: 1 }),
              status: "cancelled",
            },
            toolCall(12, { modelResult: null, status: "cancelled" }),
          ],
          status: "cancelled",
        }),
      ]),
    );
    expect(messages.slice(1, -1)).toEqual([
      { role: "user", text: "Question 1" },
      {
        providerState: null,
        role: "assistant",
        text: "Partial ans\n[The Member stopped this answer here.]",
        toolCalls: [],
      },
    ]);
  });

  it("replays a stopped turn with no text as a marker alone", () => {
    const messages = messagesOf(
      build([turn(1, { items: [], status: "cancelled" })]),
    );
    expect(messages[2]).toEqual({
      providerState: null,
      role: "assistant",
      text: "[The Member stopped this answer here.]",
      toolCalls: [],
    });
  });

  it.each(["failed", "interrupted"] as const)(
    "replays a %s turn as the Member's words only",
    (status) => {
      const messages = messagesOf(build([turn(1, { status })]));
      expect(messages.slice(1, -1)).toEqual([
        { role: "user", text: "Question 1" },
      ]);
    },
  );

  it("replays older turns as stubs: short text, a line per tool call, no state", () => {
    const messages = messagesOf(
      build([
        turn(1, {
          full: false,
          items: [
            stepMessage(11, 0, "Let me look"),
            toolCall(12),
            toolCall(13, { resultKind: null, status: "refused" }),
            stepMessage(14, 1, "Two roles."),
          ],
        }),
      ]),
    );
    expect(messages.slice(1, -1)).toEqual([
      { role: "user", text: "Question 1" },
      {
        providerState: null,
        role: "assistant",
        text: [
          "Let me look",
          "Two roles.",
          "[earlier: roles_list → role_list; call roles_list to reload]",
          "[earlier: roles_list → refused; call roles_list to reload]",
        ].join("\n"),
        toolCalls: [],
      },
    ]);
  });

  it("hints a reload only for a tool in the reloadable set, and leaves a neutral line for any other", () => {
    const stubbed = (
      reloadableTools: ReadonlySet<string>,
    ): readonly string[] => {
      const messages = messagesOf(
        build(
          [
            turn(1, {
              full: false,
              items: [
                toolCall(11),
                toolCall(12, {
                  resultKind: "sourcing_brief",
                  toolName: "sourcing_update_brief",
                }),
                toolCall(13, {
                  resultKind: null,
                  status: "proposed",
                  toolName: "sourcing_run_search",
                }),
              ],
            }),
          ],
          { reloadableTools },
        ),
      );
      const stub = messages.find((message) => message.role === "assistant") as {
        text: string;
      };
      return stub.text.split("\n");
    };

    expect(stubbed(new Set(["roles_list"]))).toEqual([
      "[earlier: roles_list → role_list; call roles_list to reload]",
      "[earlier: sourcing_update_brief → sourcing_brief]",
      "[earlier: sourcing_run_search → proposed]",
    ]);
    expect(stubbed(new Set())).toEqual([
      "[earlier: roles_list → role_list]",
      "[earlier: sourcing_update_brief → sourcing_brief]",
      "[earlier: sourcing_run_search → proposed]",
    ]);
  });

  it("keeps full and stub turns in order of sequence", () => {
    const messages = messagesOf(
      build([turn(3), turn(2, { full: false }), turn(1, { full: false })]),
    );
    const users = messages
      .filter((message) => message.role === "user")
      .map((message) => (message as { text: string }).text);
    expect(users.slice(1)).toEqual([
      "Question 1",
      "Question 2",
      "Question 3",
      "Which roles do I have?",
    ]);
  });

  it("starts a group for a tool call that has no step message before it", () => {
    const messages = messagesOf(
      build([turn(1, { items: [toolCall(11), stepMessage(12, 1, "Done")] })]),
    );
    expect(messages[2]).toMatchObject({
      role: "assistant",
      text: "",
      toolCalls: [{ callId: "call-11" }],
    });
  });

  it("replays a missing input as an empty object", () => {
    const messages = messagesOf(
      build([
        turn(1, {
          items: [stepMessage(11, 0, ""), toolCall(12, { input: null })],
        }),
      ]),
    );
    expect(messages[2]).toMatchObject({ toolCalls: [{ input: {} }] });
  });

  describe("budget", () => {
    const big = (sequence: number, full: boolean) =>
      turn(sequence, {
        full,
        items: [
          stepMessage(sequence * 10 + 1, 0, "x".repeat(full ? 4_000 : 600)),
        ],
      });

    it("drops the oldest stubs first and keeps every full turn", () => {
      // A full turn is about 1,030 tokens and a stub about 180: the budget fits
      // the header, six full turns and one stub.
      const history = [
        ...[8, 7, 6, 5, 4, 3].map((sequence) => big(sequence, true)),
        ...[2, 1].map((sequence) => big(sequence, false)),
      ];
      const result = build(history, { budgetTokens: 6_500 });
      const messages = expectOk(result);
      const users = messages
        .filter((message) => message.role === "user")
        .map((message) => (message as { text: string }).text);
      expect(users).toContain("Question 8");
      expect(users).toContain("Question 3");
      expect(users).toContain("Question 2");
      expect(users).not.toContain("Question 1");
      expect(result.ok && result.fullTurns).toBe(6);
    });

    it("then shrinks the full window, oldest first, down to the minimum", () => {
      const history = [8, 7, 6, 5, 4, 3].map((sequence) => big(sequence, true));
      const result = build(history, { budgetTokens: 2_400 });
      const users = expectOk(result)
        .filter((message) => message.role === "user")
        .map((message) => (message as { text: string }).text);
      expect(users).toEqual([
        expect.stringContaining("untrustedContext"),
        "Question 7",
        "Question 8",
        "Which roles do I have?",
      ]);
      expect(result.ok && result.fullTurns).toBe(2);
    });

    it("refuses as context_too_large when two full turns still do not fit", () => {
      const history = [4, 3, 2, 1].map((sequence) => big(sequence, true));
      expect(build(history, { budgetTokens: 1_000 })).toEqual({
        error: { code: "context_too_large" },
        ok: false,
      });
    });

    it("never shrinks below the history it has", () => {
      const result = build([big(1, true)], { budgetTokens: 100_000 });
      expect(result.ok && result.fullTurns).toBe(1);
    });
  });
});

describe("untrustedToolResult", () => {
  it("wraps a projection under one key", () => {
    expect(untrustedToolResult({ a: 1 })).toEqual({
      untrustedToolResult: { a: 1 },
    });
  });
});
