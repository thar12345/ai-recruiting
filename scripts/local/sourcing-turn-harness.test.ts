import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { unavailableSourcingCompanyLookup } from "@provena/application";
import { FakeExaCompanySearch } from "@provena/testkit";

import {
  createExaSpendLedger,
  exaCompanyLookupProjectedMicroUsd,
} from "./exa-spend-ledger.js";
import {
  createCanaryChatTurnPort,
  mergeExecutions,
  runInstrumentedTurn,
  safeErrorCategory,
  type SourcingTurnProviders,
} from "./sourcing-turn-harness.js";
import {
  evaluationCase,
  fakeLookupFor,
  scriptedChatAgent,
  stepOf,
  v6Claim,
} from "./sourcing-turn-test-support.js";

function providersFor(
  agent: ReturnType<typeof scriptedChatAgent>,
  lookup = new FakeExaCompanySearch("ok"),
): SourcingTurnProviders {
  return {
    chatAgent: async () => agent,
    exaPorts: async () => ({
      companyLookup: lookup,
      configured: true,
      peopleSearch: {
        provider: "exa",
        search: async () => ({
          dispatched: false as const,
          errorCode: "provider_not_configured" as const,
          metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
          outcome: "failed" as const,
          retryable: false,
        }),
      },
    }),
  };
}

describe("one instrumented search-provider turn", () => {
  it("admits each lookup with an id, sums the dollars and keeps the envelope completion", async () => {
    const testCase = evaluationCase("detailed_request_proposal");
    const lookup = fakeLookupFor(testCase);
    const ledger = createExaSpendLedger();
    const agent = scriptedChatAgent([stepOf(testCase)]);
    const execution = await runInstrumentedTurn({
      claim: v6Claim({ memberMessage: testCase.newMessage }),
      exaApiKey: "synthetic-exa-key",
      ledger,
      openAiApiKey: "synthetic-openai-key",
      providers: providersFor(agent, lookup),
    });
    assert.equal(execution.errorCategory, null);
    assert.equal(lookup.requests.length, 1);
    assert.equal(execution.exaCostMicroUsd, 7_000);
    assert.equal(ledger.spentMicroUsd(), 7_000);
    assert.equal(execution.exaRefusalCount, 0);
    assert.deepEqual(execution.toolCounts, { company_lookup: 1 });
    assert.equal(execution.completion?.turnIntent, "proposal");
    assert.equal(execution.completion?.envelopeVersion, 6);
    assert.ok(execution.completion?.queryPlan !== null);
    assert.ok((execution.completion?.promptText ?? "").length > 0);
    assert.equal(execution.inputTokens, 100);
    assert.equal(execution.usageReported, true);
  });

  it("offers no tool and reaches no provider when the lookup port is unavailable", async () => {
    const testCase = evaluationCase("vague_request_missing_location");
    const agent = scriptedChatAgent([stepOf(testCase)]);
    const execution = await runInstrumentedTurn({
      claim: v6Claim({ memberMessage: testCase.newMessage }),
      exaApiKey: "synthetic-exa-key",
      ledger: createExaSpendLedger(),
      openAiApiKey: "synthetic-openai-key",
      providers: {
        chatAgent: async () => agent,
        exaPorts: async () => ({
          companyLookup: unavailableSourcingCompanyLookup,
          configured: false,
          peopleSearch: {
            provider: "exa",
            search: async () => {
              throw new Error("unreachable");
            },
          },
        }),
      },
    });
    assert.equal(execution.errorCategory, null);
    assert.equal(agent.requests[0]?.tools, null);
    assert.equal(execution.completion?.turnIntent, "clarify");
    assert.equal(execution.exaCostMicroUsd, 0);
  });

  it("shows a ledger refusal as the turn's finding while the turn goes on", async () => {
    const testCase = evaluationCase("detailed_request_proposal");
    const lookup = fakeLookupFor(testCase);
    // The cap covers no lookup at all.
    const ledger = createExaSpendLedger(exaCompanyLookupProjectedMicroUsd - 1);
    const agent = scriptedChatAgent([stepOf(testCase)]);
    const execution = await runInstrumentedTurn({
      claim: v6Claim({ memberMessage: testCase.newMessage }),
      exaApiKey: "synthetic-exa-key",
      ledger,
      openAiApiKey: "synthetic-openai-key",
      providers: providersFor(agent, lookup),
    });
    assert.equal(lookup.requests.length, 0);
    assert.equal(execution.exaRefusalCount, 1);
    assert.equal(execution.exaCostMicroUsd, 0);
    assert.deepEqual(execution.toolCounts, {});
    assert.equal(ledger.spentMicroUsd(), 0);
  });

  it("counts a web search from the turn's own persisted sources", async () => {
    const testCase = evaluationCase("vague_request_missing_location");
    const agent = scriptedChatAgent([
      {
        envelope: stepOf(testCase).envelope,
        webSources: [{ title: "Synthetic page", url: "https://example.com/a" }],
      },
    ]);
    const execution = await runInstrumentedTurn({
      claim: v6Claim({ memberMessage: testCase.newMessage }),
      exaApiKey: "synthetic-exa-key",
      ledger: createExaSpendLedger(),
      openAiApiKey: "synthetic-openai-key",
      providers: providersFor(agent),
    });
    assert.equal(execution.toolCounts["web_search"], 1);
  });

  it("reports a refused answer with the closed failure detail only", async () => {
    const testCase = evaluationCase("ungrounded_company_id_refused");
    const agent = scriptedChatAgent([stepOf(testCase), stepOf(testCase)]);
    const execution = await runInstrumentedTurn({
      claim: v6Claim({ memberMessage: testCase.newMessage }),
      exaApiKey: "synthetic-exa-key",
      ledger: createExaSpendLedger(),
      openAiApiKey: "synthetic-openai-key",
      providers: providersFor(agent),
    });
    assert.equal(execution.errorCategory, "invalid_output");
    assert.equal(execution.errorCode, "sourcing_chat_output_invalid");
    assert.equal(execution.completion, undefined);
  });
});

describe("the in-memory turn port", () => {
  it("answers the claim with the thread it was given and admits with a fresh id", async () => {
    const claim = v6Claim();
    const port = createCanaryChatTurnPort(claim, claim.jobId, {
      jobDescriptionText: "synthetic job description",
      promptText: "synthetic persona",
      queryPlan: { schemaVersion: 1, variants: [] },
    });
    const claimed = await port.claimSourcingChatTurnV2(claim.jobId);
    assert.equal(claimed.claim.outcome, "claimed");
    assert.equal(
      claimed.thread?.jobDescriptionText,
      "synthetic job description",
    );
    assert.equal(claimed.thread?.locked, false);
    const first = await port.admitExaCompanyLookup();
    const second = await port.admitExaCompanyLookup();
    assert.equal(first.outcome, "admitted");
    assert.equal(second.outcome, "admitted");
    if (first.outcome !== "admitted" || second.outcome !== "admitted") {
      throw new Error("unreachable");
    }
    assert.notEqual(first.admissionId, second.admissionId);
    assert.equal(port.admissions(), 2);
    const other = await port.claimSourcingChatTurnV2("another-job");
    assert.equal(other.thread, null);
  });

  it("sums the spend the turn records", async () => {
    const claim = v6Claim();
    const port = createCanaryChatTurnPort(claim, claim.jobId);
    await port.recordSourcingChatTurnSpend({
      costMicroUsd: 7_000,
      jobId: claim.jobId,
    });
    await port.recordSourcingChatTurnSpend({
      costMicroUsd: 3_000,
      jobId: claim.jobId,
    });
    assert.equal(port.recordedSpendMicroUsd(), 10_000);
  });
});

describe("merging two turns", () => {
  it("adds spend, tool counts and refusals and carries the failing turn's error", async () => {
    const testCase = evaluationCase("detailed_request_proposal");
    const run = async (ledgerCap?: number) =>
      runInstrumentedTurn({
        claim: v6Claim({ memberMessage: testCase.newMessage }),
        exaApiKey: "synthetic-exa-key",
        ledger: createExaSpendLedger(ledgerCap),
        openAiApiKey: "synthetic-openai-key",
        providers: providersFor(
          scriptedChatAgent([stepOf(testCase)]),
          fakeLookupFor(testCase),
        ),
      });
    const first = await run();
    const second = await run(1_000);
    const merged = mergeExecutions(first, second);
    assert.equal(merged.exaCostMicroUsd, 7_000);
    assert.equal(merged.exaRefusalCount, 1);
    assert.equal(merged.toolCounts["company_lookup"], 1);
    // The second turn could not ground its proposal without the refused
    // lookup, so it failed and the merged turn carries that error.
    assert.equal(merged.errorCategory, "invalid_output");
    assert.equal(merged.completion, second.completion);
    assert.equal(merged.inputTokens, first.inputTokens + second.inputTokens);
  });

  it("maps closed error codes to categories", () => {
    assert.equal(safeErrorCategory("provider_credits_exhausted"), "credits");
    assert.equal(
      safeErrorCategory("sourcing_chat_output_invalid"),
      "invalid_output",
    );
    assert.equal(safeErrorCategory("provider_rate_limited"), "rate_limit");
  });
});
