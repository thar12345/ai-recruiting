import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";

import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";

import type {
  CandidateScorer,
  StrategyExpansionAgent,
  StrategyFeedbackReviewAgent,
  OutboxEventPublisherPort,
} from "@provena/application";
import {
  candidateImportExecuteRequestedEnvelopeSchema,
  strategyContentV3Schema,
  strategyExpansionGenerateRequestedEnvelopeSchema,
  strategyFeedbackReviewGenerateRequestedEnvelopeSchema,
  sourcingResultEvaluateRequestedSchema,
  sourcingRunExecuteRequestedEnvelopeSchema,
  type SourcingResultEvaluateRequested,
  type SourcingRunExecuteRequestedEnvelope,
} from "@provena/contracts";
import type { Database } from "@provena/database";
import {
  evaluateSourcingAssessment,
  type SourcingEvaluationInput,
} from "@provena/domain";
import {
  createCrustCandidateImportLookup,
  createCrustProfessionalSearch,
} from "@provena/integrations/crust";

import { createRecoverA5Sourcing } from "../src/inngest/a5-sourcing-recovery";
import { createA5SourcingOutboxDispatcher } from "../src/inngest/a5-sourcing-outbox-dispatcher";
import { createExecuteSourcingRun } from "../src/inngest/execute-sourcing-run";
import { createEvaluateSourcingResult } from "../src/inngest/evaluate-sourcing-result";
import { createExecuteCandidateImport } from "../src/inngest/execute-candidate-import";
import { createGenerateStrategyExpansion } from "../src/inngest/generate-strategy-expansion";
import { createGenerateStrategyFeedbackReview } from "../src/inngest/generate-strategy-feedback-review";

export type SourcingContinuation =
  | "imports"
  | "recover"
  | "expansion"
  | "feedback_no_change"
  | "feedback_changed";

export const sourcingPrivateSentinel = "A5_PRIVATE_SYNTHETIC_EVIDENCE";
const credentialSentinel = "a5-synthetic-credential-never-serialize";
const requestIdSentinel = "a5-private-provider-request-never-serialize";

type CapturedEvent = Readonly<{ id: string; name: string; data: unknown }>;

/** Production workers and adapters, with external HTTP and AI replaced explicitly. */
export function createSourcingTestHarness(
  database: Database,
  options: Readonly<{
    identityPrefix: string;
    profileCount?: number;
    qualifiedCount?: number;
    workflowRunId?: string;
  }>,
) {
  const profileCount = options.profileCount ?? 300;
  const qualifiedCount = options.qualifiedCount ?? 19;
  assert(profileCount >= 0 && profileCount <= 500);
  const events: CapturedEvent[] = [];
  const publicResults: unknown[] = [];
  const scoredInputCounts = new Map<string, number>();
  let searchCallCount = 0;
  let importLookupCalls = 0;
  let proposalCalls = 0;
  let selectedImportAcknowledgmentsLost = 0;
  let loseSearchSettlementAcknowledgment = false;
  let loseChildAcknowledgment = false;
  let searchSettlementAcknowledgmentsLost = 0;
  let childAcknowledgmentsLost = 0;
  const inngest = new Inngest({ id: "a5-durable-acceptance", isDev: true });
  const parentRunId = options.workflowRunId ?? randomUUID();

  const search = createCrustProfessionalSearch({
    apiKey: credentialSentinel,
    fetchApi: async (_url, init) => {
      searchCallCount += 1;
      const request = JSON.parse(String(init?.body)) as { limit: number };
      assert(request.limit >= profileCount);
      return new Response(
        JSON.stringify({
          profiles: Array.from({ length: profileCount }, (_, ordinal) => ({
            crustdata_person_id:
              Number.parseInt(options.identityPrefix.slice(0, 8), 16) * 1_000 +
              ordinal +
              1,
            basic_profile: {
              name: `Synthetic Sourcing Person ${ordinal}`,
              headline: `${sourcingPrivateSentinel} ${ordinal < qualifiedCount ? "qualified" : "missed"} ${ordinal}: ${ordinal < qualifiedCount ? "built outbound pipeline systems in small companies" : "worked exclusively on unrelated enterprise operations without outbound or small-company experience"}.`,
              normalized_title: {
                department: "Sales",
                matched_title: "Sales Development Representative",
              },
              location: {
                raw: "Toronto, Canada",
                city: "Toronto",
                country: "Canada",
              },
            },
            // Additive V2 facts; a V1 projection normalizes without them.
            metadata: { updated_at: "2026-08-30T00:00:00Z" },
            profile_ranking: 1_000 + ordinal,
            social_handles: {
              professional_network_identifier: {
                profile_url: `https://www.linkedin.com/in/a5-${options.identityPrefix}-${ordinal}`,
              },
            },
            experience: {
              employment_details: {
                current: [
                  {
                    name: "Synthetic Early Stage Company",
                    title: "SDR",
                    start_date: "2024-01-01",
                    is_primary: true,
                    is_default: true,
                    seniority_level: "Entry",
                    function_category: "Sales",
                    company_status: "active",
                    company_headcount_range: "11-50",
                    years_at_company_raw: 2,
                  },
                ],
                past: [],
              },
            },
          })),
          total_count: profileCount,
          next_cursor: null,
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-credits-used": (profileCount * 0.03).toFixed(3),
            "x-request-id": requestIdSentinel,
          },
        },
      );
    },
  });

  const scorer: CandidateScorer = {
    configured: true,
    provider: "openai",
    async score(request) {
      const input = JSON.parse(
        request.inputCanonicalJson,
      ) as SourcingEvaluationInput;
      const headline = input.professionalEvidence.find(
        (field) => field.fieldId === "basic_profile.headline",
      );
      assert(
        headline?.availability === "present" && headline.valueJson !== null,
      );
      scoredInputCounts.set(
        headline.valueJson,
        (scoredInputCounts.get(headline.valueJson) ?? 0) + 1,
      );
      const qualified = headline.valueJson.includes(" qualified ");
      const headlineText = String(JSON.parse(headline.valueJson));
      const evidence = [
        { fieldId: headline.fieldId, valueJson: headline.valueJson },
      ];
      // Policy v2 criteria the Search scope cannot resolve must stay unknown
      // and cite the withheld summary; policy v1 inputs carry no such flag.
      const unresolvable = new Set(
        input.schemaVersion === 2
          ? input.criteria
              .filter((criterion) => !criterion.resolvableOnThisScope)
              .map((criterion) => criterion.id)
          : [],
      );
      const withheldSummary = [
        { fieldId: "basic_profile.summary", valueJson: null },
      ];
      const resolvablePositives = input.criteria.filter(
        (criterion) =>
          criterion.effect === "positive" && !unresolvable.has(criterion.id),
      );
      const firstPositive = input.criteria.find(
        (criterion) => criterion.effect === "positive",
      );
      const limited = input.criteria.some(
        (criterion) =>
          criterion.effect === "positive" && unresolvable.has(criterion.id),
      );
      const headlineSentence = headlineText.replace(/\.$/u, "");
      const response = {
        dispatched: true as const,
        outcome: "succeeded" as const,
        inputTokenCount: 100,
        outputTokenCount: 100,
        providerResponseId: requestIdSentinel,
        usageMeasurementStatus: "measured" as const,
        output: {
          schemaVersion: 1 as const,
          assessments: input.criteria.map((criterion) =>
            unresolvable.has(criterion.id)
              ? {
                  criterionId: criterion.id,
                  effect: criterion.effect,
                  magnitude: criterion.magnitude,
                  evidence: withheldSummary,
                  explanation:
                    "Search evidence cannot establish this criterion.",
                  fulfillment: 0,
                  outcome: "unknown" as const,
                  severity: 0,
                }
              : {
                  criterionId: criterion.id,
                  effect: criterion.effect,
                  magnitude: criterion.magnitude,
                  evidence: criterion.effect === "penalty" ? [] : evidence,
                  explanation:
                    "Synthetic assessment grounded in the exact supplied headline.",
                  fulfillment:
                    criterion.effect === "positive" && qualified ? 1 : 0,
                  outcome:
                    criterion.effect === "penalty"
                      ? ("not_applicable" as const)
                      : qualified
                        ? ("matched" as const)
                        : ("missed" as const),
                  severity: 0,
                },
          ),
          reason:
            resolvablePositives.length === 0
              ? {
                  criterionIds:
                    firstPositive === undefined ? [] : [firstPositive.id],
                  evidence: withheldSummary,
                  text: `${firstPositive?.label} has insufficient evidence and requires manual review.`,
                }
              : {
                  criterionIds: resolvablePositives.map(
                    (criterion) => criterion.id,
                  ),
                  evidence,
                  text: `${resolvablePositives[0]?.label}: ${headlineSentence}${limited ? " with limited evidence" : ""}.`,
                },
        },
      };
      assert(
        evaluateSourcingAssessment(input, response.output).ok,
        "Synthetic scoring output must satisfy the production evidence policy.",
      );
      return response;
    },
  };

  const importLookup = createCrustCandidateImportLookup({
    apiKey: credentialSentinel,
    fetchApi: async (_url, init) => {
      importLookupCalls += 1;
      const input = JSON.parse(String(init?.body)) as {
        limit: number;
        filters: { conditions: { field: string; value: string }[] };
      };
      assert.equal(input.limit, 2);
      const fullName = input.filters.conditions.find(
        (item) => item.field === "basic_profile.name",
      )?.value;
      const company = input.filters.conditions.find(
        (item) =>
          item.field === "experience.employment_details.current.company_name",
      )?.value;
      const ambiguous = fullName === "Synthetic A5 Ambiguous Person";
      const profiles = ambiguous
        ? [0, 1].map((ordinal) => ({
            crustdata_person_id:
              Number.parseInt(options.identityPrefix.slice(0, 8), 16) * 1000 +
              801 +
              ordinal,
            basic_profile: {
              name: fullName,
              headline: `${sourcingPrivateSentinel} qualified ambiguous match ${ordinal}: built outbound pipeline systems in small companies.`,
            },
            social_handles: {
              professional_network_identifier: {
                profile_url: `https://www.linkedin.com/in/a5-${options.identityPrefix}-ambiguous-${ordinal}`,
              },
            },
            experience: {
              employment_details: {
                current: [
                  {
                    name: company,
                    title: ordinal === 0 ? "SDR" : "Founding SDR",
                    start_date: "2024-01-01",
                    is_primary: true,
                  },
                ],
                past: [],
              },
            },
          }))
        : [];
      return new Response(
        JSON.stringify({
          profiles,
          total_count: profiles.length,
          next_cursor: null,
        }),
        {
          headers: {
            "content-type": "application/json",
            "x-credits-used": (profiles.length * 0.03).toFixed(3),
            "x-request-id": requestIdSentinel,
          },
        },
      );
    },
  });
  const expansionAgent: StrategyExpansionAgent = {
    async generate(input) {
      proposalCalls += 1;
      assert.equal(input.aggregates.qualifiedCount, 19);
      // Broaden the generated size preference while retaining every hard rule.
      // New expansion requests are admitted only from a Filters V3 base.
      const afterState = strategyContentV3Schema.parse(
        JSON.parse(JSON.stringify(input.baseContent), (_key, value: unknown) =>
          typeof value === "object" &&
          value !== null &&
          "kind" in value &&
          value.kind === "integer_bound" &&
          "id" in value &&
          value.id === "target_headcount"
            ? { ...value, value: 1000 }
            : value,
        ),
      );
      return {
        status: "succeeded",
        usage: {
          estimatedCostMilliUsd: 0,
          inputTokens: 100,
          outputTokens: 100,
        },
        output: {
          schemaVersion: 1,
          afterState,
          changedBlocks: ["filters"],
          reason:
            "Only nineteen candidates qualified; review a broader company-size preference.",
          sourceReferences: [
            { sourceKind: "aggregate", sourceKey: "qualifiedCount" },
          ],
          warnings: [],
        },
      };
    },
  };
  const feedbackAgent = (changed: boolean): StrategyFeedbackReviewAgent => ({
    async generate(input) {
      proposalCalls += 1;
      return {
        status: "succeeded",
        usage: {
          estimatedCostMilliUsd: 0,
          inputTokens: 100,
          outputTokens: 100,
        },
        output: {
          schemaVersion: 1,
          afterState: changed
            ? {
                ...input.baseContent,
                criteria: {
                  ...input.baseContent.criteria,
                  items: input.baseContent.criteria.items.map((item, index) =>
                    index === 0
                      ? {
                          ...item,
                          description: `${item.description} Assess the reviewed scope.`,
                        }
                      : item,
                  ),
                },
              }
            : input.baseContent,
          changedBlocks: changed ? ["criteria"] : [],
          reason: changed
            ? "Clarify the criterion using the exact reviewed feedback."
            : "The reviewed feedback supports retaining the current Strategy.",
          sourceFeedbackEventIds: input.feedbackInputs.map(
            (item) => item.feedbackEventId,
          ),
          warnings: [],
        },
      };
    },
  });

  const publisher: OutboxEventPublisherPort = {
    async publish(publication) {
      events.push({
        id: publication.externalEventId,
        name: publication.eventName,
        data: publication.envelope,
      });
      return {
        outcome: "accepted",
        externalEventId: publication.externalEventId,
      };
    },
  };
  const importRunIds = new Map<string, string>();
  const store: Database = {
    ...database,
    async registerCandidateImportWorkflow(command) {
      const result = await database.registerCandidateImportWorkflow(command);
      if (result.outcome === "registered" || result.outcome === "replayed") {
        importRunIds.set(command.importId, result.sourcingRunId);
        const progress = await database.reconcileSourcingRun({
          correlationId: command.correlationId,
          sourcingRunId: result.sourcingRunId,
        });
        assert(
          progress.outcome === "stale" ||
            (selectedImportAcknowledgmentsLost > 0 &&
              progress.outcome === "reconciled" &&
              progress.status === "evaluating"),
          "Reconciliation must preserve an import before row resolution or recover its committed selection.",
        );
      }
      return result;
    },
    async settleCandidateImportRow(command) {
      const result = await database.settleCandidateImportRow(command);
      if (
        command.receipt.sourceReceiptId !== undefined &&
        selectedImportAcknowledgmentsLost === 0 &&
        result.outcome === "settled"
      ) {
        selectedImportAcknowledgmentsLost += 1;
        throw new Error("synthetic_selected_import_commit_ack_lost");
      }
      return result;
    },
    async surfaceCandidateImportResults(command) {
      const sourcingRunId = importRunIds.get(command.importId);
      assert(sourcingRunId, "Import registration must supply its exact Run.");
      const progress = await database.reconcileSourcingRun({
        correlationId: command.correlationId,
        sourcingRunId,
      });
      assert(
        progress.outcome === "reconciled" && progress.status === "evaluating",
        "Reconciliation must preserve resolved import references before surfacing.",
      );
      return database.surfaceCandidateImportResults(command);
    },
    async settleSourcingSearchAttempt(command) {
      const result = await database.settleSourcingSearchAttempt(command);
      if (loseSearchSettlementAcknowledgment) {
        loseSearchSettlementAcknowledgment = false;
        searchSettlementAcknowledgmentsLost += 1;
        throw new Error("synthetic_search_commit_ack_lost");
      }
      return result;
    },
    async acknowledgeSourcingEvaluationDelivery(command) {
      if (loseChildAcknowledgment) {
        loseChildAcknowledgment = false;
        childAcknowledgmentsLost += 1;
        throw new Error("synthetic_child_send_ack_lost");
      }
      return database.acknowledgeSourcingEvaluationDelivery(command);
    },
  };
  const dispatcher = createA5SourcingOutboxDispatcher(inngest, store, {
    claimToken: randomUUID,
    now: () => new Date(),
    publisher,
  });
  const parent = createExecuteSourcingRun(inngest, store, search);
  const child = createEvaluateSourcingResult(inngest, store, scorer);

  function assertPublicBoundaries() {
    const serialized = JSON.stringify({ events, publicResults });
    for (const sentinel of [
      sourcingPrivateSentinel,
      credentialSentinel,
      requestIdSentinel,
    ]) {
      assert(
        !serialized.includes(sentinel),
        "Sensitive input crossed a workflow boundary.",
      );
    }
  }

  function captureContext(context: Parameters<typeof mockCtx>[0]) {
    const mocked = mockCtx(context);
    const original = mocked.step.run;
    const capturing: typeof original = Object.assign(
      (
        id: Parameters<typeof original>[0],
        handler: Parameters<typeof original>[1],
      ) =>
        original(id, async () => {
          try {
            const result = await handler();
            publicResults.push(result);
            assertPublicBoundaries();
            return result;
          } catch (error) {
            publicResults.push(
              inspect(error, {
                customInspect: false,
                depth: null,
                getters: false,
                maxArrayLength: Infinity,
                maxStringLength: Infinity,
                showHidden: true,
              }),
            );
            assertPublicBoundaries();
            throw error;
          }
        }),
      original,
    );
    return { ...mocked, step: { ...mocked.step, run: capturing } };
  }

  return {
    events,
    scoredInputCounts,
    get selectedImportAcknowledgmentsLost() {
      return selectedImportAcknowledgmentsLost;
    },
    get importLookupCalls() {
      return importLookupCalls;
    },
    get proposalCalls() {
      return proposalCalls;
    },
    get searchCallCount() {
      return searchCallCount;
    },
    get scoringCallCount() {
      return [...scoredInputCounts.values()].reduce(
        (sum, count) => sum + count,
        0,
      );
    },
    get faultCounts() {
      return { searchSettlementAcknowledgmentsLost, childAcknowledgmentsLost };
    },
    injectLostAcknowledgments() {
      loseSearchSettlementAcknowledgment = true;
      loseChildAcknowledgment = true;
    },
    assertPublicBoundaries,
    async dispatch() {
      const result: Readonly<{ error?: unknown; result?: unknown }> =
        await new InngestTestEngine({
          function: dispatcher,
          transformCtx: captureContext,
        }).execute({
          events: [{ name: "provena/outbox.scan.requested.v1", data: {} }],
        });
      assert.equal(result.error, undefined, "A5 dispatcher failed.");
      publicResults.push(result.result);
      assertPublicBoundaries();
    },
    runEvents(runId: string) {
      return events
        .filter(
          (event) => event.name === "provena/sourcing-run.execute.requested.v1",
        )
        .map((event) =>
          sourcingRunExecuteRequestedEnvelopeSchema.parse(event.data),
        )
        .filter((event) => event.recordId === runId);
    },
    childEvents(runId: string) {
      const unique = new Map<string, SourcingResultEvaluateRequested>();
      for (const event of events) {
        if (event.name !== "provena/sourcing-result.evaluate.requested.v1")
          continue;
        const data = sourcingResultEvaluateRequestedSchema.parse(event.data);
        if (data.sourcingRunId === runId) unique.set(event.id, data);
      }
      return [...unique.values()];
    },
    async continue(kind: SourcingContinuation, roleId: string) {
      if (kind === "recover") {
        const result: Readonly<{ error?: unknown; result?: unknown }> =
          await new InngestTestEngine({
            function: createRecoverA5Sourcing(inngest, store),
            transformCtx: (context) => {
              const mocked = captureContext(context);
              return {
                ...mocked,
                step: {
                  ...mocked.step,
                  sendEvent: (async (_id: unknown, value: unknown) => {
                    const captured = value as CapturedEvent;
                    sourcingResultEvaluateRequestedSchema.parse(captured.data);
                    events.push(captured);
                    return { ids: [captured.id] };
                  }) as typeof mocked.step.sendEvent,
                },
              };
            },
          }).execute({
            events: [
              { name: "provena/sourcing.reconcile.requested.v1", data: {} },
            ],
          });
        assert.equal(result.error, undefined, "Sourcing recovery failed.");
        publicResults.push(result.result);
        assertPublicBoundaries();
        return;
      }
      const eventName =
        kind === "imports"
          ? "provena/candidate-import.execute.requested.v1"
          : kind === "expansion"
            ? "provena/strategy-expansion.generate.requested.v1"
            : "provena/strategy-feedback-review.generate.requested.v1";
      const matching = events.filter(
        (event) =>
          event.name === eventName &&
          typeof event.data === "object" &&
          event.data !== null &&
          "roleId" in event.data &&
          event.data.roleId === roleId,
      );
      assert(matching.length > 0, "Missing committed continuation event.");
      for (const event of matching) {
        if (kind === "imports") {
          const data = candidateImportExecuteRequestedEnvelopeSchema.parse(
            event.data,
          );
          const worker = createExecuteCandidateImport(
            inngest,
            store,
            importLookup,
          );
          const executeImport = () =>
            new InngestTestEngine({
              function: worker,
              transformCtx: (context) => {
                const mocked = captureContext(context);
                return {
                  ...mocked,
                  step: {
                    ...mocked.step,
                    sendEvent: (async (_id: unknown, value: unknown) => {
                      const captured = value as CapturedEvent;
                      sourcingResultEvaluateRequestedSchema.parse(
                        captured.data,
                      );
                      events.push(captured);
                      return { ids: [captured.id] };
                    }) as typeof mocked.step.sendEvent,
                  },
                };
              },
            }).execute({ events: [{ name: eventName, data }] });
          const acknowledgmentsLostBefore = selectedImportAcknowledgmentsLost;
          let result: Readonly<{ error?: unknown; result?: unknown }> =
            await executeImport();
          if (
            result.error !== undefined &&
            acknowledgmentsLostBefore === 0 &&
            selectedImportAcknowledgmentsLost === 1
          ) {
            assert.equal(
              (result.error as { message?: unknown }).message,
              "synthetic_selected_import_commit_ack_lost",
              "Only the injected selected-row acknowledgement failure may recover.",
            );
            const lookupCount = importLookupCalls;
            result = await executeImport();
            assert.equal(
              importLookupCalls,
              lookupCount,
              "Lost selected-row acknowledgement cannot buy another lookup.",
            );
          }
          assert.equal(result.error, undefined, "Import worker failed.");
          publicResults.push(result.result);
        } else if (kind === "expansion") {
          const data = strategyExpansionGenerateRequestedEnvelopeSchema.parse(
            event.data,
          );
          const result: Readonly<{ error?: unknown; result?: unknown }> =
            await new InngestTestEngine({
              transformCtx: captureContext,
              function: createGenerateStrategyExpansion(
                inngest,
                store,
                expansionAgent,
              ),
            }).execute({ events: [{ name: eventName, data }] });
          assert.equal(result.error, undefined, "Expansion worker failed.");
          assert.deepEqual(result.result, {
            outcome: "proposed",
            proposalId: data.recordId,
          });
          publicResults.push(result.result);
        } else {
          const data =
            strategyFeedbackReviewGenerateRequestedEnvelopeSchema.parse(
              event.data,
            );
          const result: Readonly<{ error?: unknown; result?: unknown }> =
            await new InngestTestEngine({
              transformCtx: captureContext,
              function: createGenerateStrategyFeedbackReview(
                inngest,
                store,
                feedbackAgent(kind === "feedback_changed"),
              ),
            }).execute({ events: [{ name: eventName, data }] });
          assert.equal(result.error, undefined, "Feedback worker failed.");
          assert.deepEqual(result.result, {
            outcome: kind === "feedback_changed" ? "proposed" : "no_change",
            reviewId: data.recordId,
          });
          publicResults.push(result.result);
        }
      }
      assertPublicBoundaries();
    },
    async executeParent(
      data: SourcingRunExecuteRequestedEnvelope,
      expectLostAck = false,
    ) {
      const result: Readonly<{ error?: unknown; result?: unknown }> =
        await new InngestTestEngine({
          function: parent,
          transformCtx: (context) => {
            const mocked = captureContext(context);
            return {
              ...mocked,
              runId: parentRunId,
              step: {
                ...mocked.step,
                sendEvent: (async (_stepId: unknown, event: unknown) => {
                  const captured = event as CapturedEvent;
                  sourcingResultEvaluateRequestedSchema.parse(captured.data);
                  events.push(captured);
                  return { ids: [captured.id] };
                }) as typeof mocked.step.sendEvent,
              },
            };
          },
        }).execute({
          events: [{ name: "provena/sourcing-run.execute.requested.v1", data }],
        });
      if (!expectLostAck)
        assert.equal(result.error, undefined, "Sourcing parent failed.");
      publicResults.push(
        result.result,
        result.error === undefined ? null : String(result.error),
      );
      assertPublicBoundaries();
      return result.result;
    },
    async evaluate(data: SourcingResultEvaluateRequested) {
      const result: Readonly<{ error?: unknown; result?: unknown }> =
        await new InngestTestEngine({
          function: child,
          transformCtx: captureContext,
        }).execute({
          events: [
            { name: "provena/sourcing-result.evaluate.requested.v1", data },
          ],
        });
      assert.equal(result.error, undefined, "Sourcing evaluator failed.");
      publicResults.push(result.result);
      assertPublicBoundaries();
      return result.result;
    },
  };
}
