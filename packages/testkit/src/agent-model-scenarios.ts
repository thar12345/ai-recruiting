import type { FakeAgentStep } from "./agent-model-fake.ts";
import { agentToolFakeIds as ids } from "./agent-tool-fakes.ts";

/**
 * Named scripts for the fake agent model. Each one is a whole turn a model
 * could take, written against the synthetic world of `FakeAgentToolPorts`:
 * Northwind Synthetic and its Roles are `companyA`, `roleA1` and `roleA2`,
 * Contoso Synthetic is `companyB` with `roleB1`. A test picks a scenario by
 * name instead of spelling a script out, so the stories the browser suite, the
 * handler tests and the eval harness all rehearse stay the same stories.
 */

const rolesCall = {
  input: { companyId: null, status: null },
  toolName: "roles_list",
} as const;

export const agentModelScenarios = Object.freeze({
  /** A read, then an answer in several deltas. */
  answerWithRead: Object.freeze<readonly FakeAgentStep[]>([
    { toolCalls: [rolesCall] },
    { text: ["You have ", "two active ", "roles."] },
  ]),
  /** The model reads, finds a conflict, reads again and explains it. */
  conflictThenReadThenExplain: Object.freeze<readonly FakeAgentStep[]>([
    {
      toolCalls: [
        {
          input: { companyId: ids.companyA, roleId: null },
          toolName: "focus_set",
        },
      ],
    },
    {
      toolCalls: [
        { input: { companyId: ids.companyA }, toolName: "companies_get" },
      ],
    },
    {
      text: [
        "Someone changed this chat while I was working, so I did not change its focus. Ask me again and I will retry.",
      ],
    },
  ]),
  /** A tool call on every step: the turn must end at its step limit. */
  endlessToolCaller: Object.freeze<readonly FakeAgentStep[]>([
    { toolCalls: [rolesCall] },
  ]),
  /** The focus moves to a Company and Role, then the model says so. */
  focusThenAnswer: Object.freeze<readonly FakeAgentStep[]>([
    {
      toolCalls: [
        {
          input: { companyId: ids.companyA, roleId: ids.roleA1 },
          toolName: "focus_set",
        },
      ],
    },
    { text: ["I set the focus to Northwind Synthetic, Staff Engineer."] },
  ]),
  /** The provider fails on the first step. */
  providerFailure: Object.freeze<readonly FakeAgentStep[]>([
    { fail: { errorCode: "provider_unavailable", retryable: true } },
  ]),
  /** A paid search is proposed for the focused Role's ready brief, never started. */
  proposePaidSearch: Object.freeze<readonly FakeAgentStep[]>([
    {
      toolCalls: [
        {
          input: {
            compensationOverride: null,
            preferences: [],
            prompt: [
              {
                source: "member",
                text: "Account executives for a synthetic analytics company.",
              },
            ],
            roleId: ids.roleA1,
            variants: [
              {
                numResults: 50,
                query: "account executives selling analytics software",
              },
            ],
          },
          toolName: "sourcing_propose_search",
        },
      ],
    },
    {
      text: [
        "I proposed the search. Nothing runs until you confirm it on the card.",
      ],
    },
  ]),
  /** The activation of the focused draft Role is proposed, never done. */
  proposeRoleActivation: Object.freeze<readonly FakeAgentStep[]>([
    {
      toolCalls: [
        {
          input: { roleId: ids.roleA2, timeZone: null },
          toolName: "roles_propose_activation",
        },
      ],
    },
    {
      text: [
        "I proposed activating the Role. It stays a draft until you confirm it on the card.",
      ],
    },
  ]),
  /** The archiving of the focused Role is proposed, never done. */
  proposeRoleArchive: Object.freeze<readonly FakeAgentStep[]>([
    {
      toolCalls: [
        { input: { roleId: ids.roleA2 }, toolName: "roles_propose_archive" },
      ],
    },
    {
      text: [
        "I proposed archiving the Role. Archiving is permanent, and nothing changes until you confirm it on the card.",
      ],
    },
  ]),
  /** A Role of another Company is read under a focus on this one, then the model recovers. */
  scopeMismatchThenRecover: Object.freeze<readonly FakeAgentStep[]>([
    { toolCalls: [{ input: { roleId: ids.roleB1 }, toolName: "roles_get" }] },
    {
      text: [
        "That role belongs to another company than this chat is focused on, so I did not read it.",
      ],
    },
  ]),
  /** The model starts to answer and never finishes, until the Member stops it. */
  stallUntilStop: Object.freeze<readonly FakeAgentStep[]>([
    {
      chunkDelayMs: 400,
      stall: true,
      text: ["partial ", "answer ", "never ", "ends"],
    },
  ]),
});

export type AgentModelScenarioName = keyof typeof agentModelScenarios;
