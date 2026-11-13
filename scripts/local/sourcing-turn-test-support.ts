import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import type {
  SourcingChatAgentOutcome,
  SourcingChatAgentPort,
  SourcingChatAgentRequest,
  SourcingChatTurnClaim,
  SourcingCompanyLookupCompany,
} from "@provena/application";
import type { SourcingChatTurnOutputLenientV6 } from "@provena/contracts";
import { FakeExaCompanySearch } from "@provena/testkit";

/**
 * Test-only builders for the instrumented-turn, canary and recorder tests: the
 * evaluation fixture's hand-authored cases read as data, a claim on the
 * search-provider envelope, and a scripted chat agent that makes the lookups a
 * case recorded through the real tool executor before it answers. No provider
 * is reached.
 */

export interface RawEvaluationCase {
  readonly answers: readonly unknown[] | null;
  readonly companyBrainItems: readonly Readonly<{
    ordinal: number;
    section: string;
    text: string;
  }>[];
  readonly companyName: string;
  readonly currentPersona: Readonly<{
    promptText: string;
    spec: unknown;
  }> | null;
  readonly expect: Readonly<{ kind: string; tools: readonly string[] }>;
  readonly id: string;
  readonly jobDescription: string | null;
  readonly newMessage: string;
  readonly recentTurns: readonly Readonly<{
    agentReply: string;
    answers: readonly unknown[] | null;
    memberMessage: string;
    questions: readonly unknown[] | null;
  }>[];
  readonly recordedOutput: SourcingChatTurnOutputLenientV6;
  readonly recordedToolRounds: readonly Readonly<{
    calls: readonly Readonly<{ numResults: number; query: string }>[];
    results: readonly Readonly<{
      companies: readonly SourcingCompanyLookupCompany[];
      costMicroUsd: number | null;
    }>[];
    tool: "company_lookup";
  }>[];
  readonly roleBrainItems: readonly Readonly<{
    ordinal: number;
    section: string;
    text: string;
  }>[];
  readonly roleTitle: string;
  readonly source: "adversarial_hand_authored" | "live";
}

export function evaluationFixtureCases(): readonly RawEvaluationCase[] {
  const parsed = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/integrations/test/fixtures/sourcing-chat-evaluation.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as { cases: RawEvaluationCase[] };
  return parsed.cases;
}

export function evaluationCase(id: string): RawEvaluationCase {
  const found = evaluationFixtureCases().find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`No evaluation case ${id}.`);
  return found;
}

export function companiesRecordedBy(
  testCase: RawEvaluationCase,
): readonly SourcingCompanyLookupCompany[] {
  return testCase.recordedToolRounds.flatMap((round) =>
    round.results.flatMap((result) => result.companies),
  );
}

/** A company lookup fake answering each call with the companies the case
 * recorded for that query, and nothing for a query it never recorded. A live
 * recording's lookups return different rows per query, so one pooled answer
 * would not reproduce the rounds it holds. */
export class RecordedCompanyLookup extends FakeExaCompanySearch {
  constructor(testCase: RawEvaluationCase) {
    super("ok");
    const rowsByQuery = new Map<
      string,
      readonly SourcingCompanyLookupCompany[]
    >();
    for (const round of testCase.recordedToolRounds) {
      round.calls.forEach((call, index) => {
        rowsByQuery.set(call.query, round.results[index]?.companies ?? []);
      });
    }
    const pooled = this.lookup;
    this.lookup = async (request, context) => {
      this.setScenario({
        kind: "ok",
        rows: rowsByQuery.get(request.query) ?? [],
      });
      return pooled(request, context);
    };
  }
}

/** A company lookup fake answering as the case recorded. */
export function fakeLookupFor(
  testCase: RawEvaluationCase,
): FakeExaCompanySearch {
  return new RecordedCompanyLookup(testCase);
}

export function v6Claim(
  overrides: Partial<SourcingChatTurnClaim> = {},
): SourcingChatTurnClaim {
  return Object.freeze({
    aiRunId: randomUUID(),
    answers: null,
    baseEstimate: null,
    baseSpec: null,
    baseVersionEstimated: false,
    baseVersionId: null,
    claimToken: randomUUID(),
    companyId: randomUUID(),
    companyName: "Quillbank",
    jobId: randomUUID(),
    kind: "message",
    memberMessage: "synthetic message",
    model: "gpt-6-sol",
    outputSchema: Object.freeze({ type: "object" }),
    promptTemplate: "synthetic template",
    promptVersionId: randomUUID(),
    reasoningEffort: "medium",
    recentTurns: Object.freeze([]),
    roleId: randomUUID(),
    roleTitle: "Sales Development Representative",
    schemaVersion: 6,
    sources: Object.freeze([]),
    strategyId: null,
    turnId: randomUUID(),
    ...overrides,
  });
}

export type ScriptedStep = Readonly<{
  envelope: SourcingChatTurnOutputLenientV6;
  /** Lookups the agent makes through the real tool executor first. */
  lookups?: readonly Readonly<{ numResults: number; query: string }>[];
  /** Hosted web sources the agent reports, as a `web_search` round would. */
  webSources?: readonly Readonly<{ title: string | null; url: string }>[];
}>;

export type ScriptedAgent = SourcingChatAgentPort & {
  readonly requests: SourcingChatAgentRequest[];
};

/** Plays one step per `respond` call, in order; running out of steps fails. */
export function scriptedChatAgent(
  steps: readonly ScriptedStep[],
  usage: Readonly<{ inputTokens: number; outputTokens: number }> = {
    inputTokens: 100,
    outputTokens: 50,
  },
): ScriptedAgent {
  const requests: SourcingChatAgentRequest[] = [];
  let next = 0;
  return {
    requests,
    respond: async (request): Promise<SourcingChatAgentOutcome> => {
      requests.push(request);
      const step = steps[next];
      next += 1;
      if (step === undefined) {
        return Object.freeze({
          errorCode: "provider_unavailable" as const,
          outcome: "failed" as const,
          retryable: false,
        });
      }
      if ((step.lookups?.length ?? 0) > 0 && request.tools !== null) {
        await request.tools.executeRound(
          (step.lookups ?? []).map((lookup, index) =>
            Object.freeze({
              callId: `synthetic-call-${next}-${index}`,
              name: "company_lookup",
              rawArguments: JSON.stringify(lookup),
            }),
          ),
        );
      }
      if ((step.webSources?.length ?? 0) > 0 && request.tools !== null) {
        await request.tools.recordHostedRound({
          sources: step.webSources ?? [],
          webSearchCalls: 1,
        });
      }
      return Object.freeze({
        usage: {
          cachedInputTokens: 0,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          reasoningTokens: 0,
          webSearchCalls: 0,
        },
        envelope: step.envelope,
        inputTokenCount: usage.inputTokens,
        outcome: "answered" as const,
        outputTokenCount: usage.outputTokens,
      });
    },
  };
}

/** The scripted step a case recorded: its lookups, then its envelope. */
export function stepOf(testCase: RawEvaluationCase): ScriptedStep {
  return Object.freeze({
    envelope: testCase.recordedOutput,
    lookups: testCase.recordedToolRounds.flatMap((round) => round.calls),
  });
}
