/**
 * F8 (PRO-258): the bounded executor behind the agent's one `resolve` tool.
 *
 * Design split (`docs/plans/i-m-working-on-this-magical-adleman.md`): the
 * OpenAI adapter owns the round loop -- replay, `max_tool_calls`, the
 * deadline, forcing a final round. This module owns the rules a round must
 * obey no matter what the model or the adapter would otherwise allow: strict
 * argument validation, the per-turn call and query caps, admission through
 * the shared Crust pacing gate, writing progress once per round, the running
 * tool-call count, and the set of company ids this turn's tool results
 * actually grounded. `runSourcingChatTurn` reads that grounded set, the
 * count and whether the loop went stale after the agent returns; nothing
 * here decides what a saved spec may contain.
 *
 * A tool result is untrusted text that reaches only the model on its next
 * round -- it is JSON-stringified here and never crosses into an event, a
 * step result, or a log.
 */

import {
  resolveToolArgumentsSchema,
  resolveToolJsonSchema,
  resolveToolName,
  sourcingChatToolMaximumCallsPerTurn,
  sourcingChatToolMaximumQueriesPerTurn,
  type SourcingResolveKind,
} from "@provena/contracts";

import type {
  SourcingResolveCallContext,
  SourcingResolvePort,
} from "./sourcing-resolve-port.ts";

export type SourcingChatToolCall = Readonly<{
  /** The opaque id the adapter pairs this call's output to. */
  callId: string;
  /** Raw, model-authored JSON text -- never trusted to match the schema. */
  rawArguments: string;
}>;

export type SourcingChatToolOutput = Readonly<{
  callId: string;
  output: string;
}>;

export type SourcingChatToolDefinition = Readonly<{
  description: string;
  name: string;
  parameters: Record<string, unknown>;
  strict: true;
}>;

export type SourcingChatToolExecutorResult =
  | Readonly<{
      outcome: "completed";
      outputs: readonly SourcingChatToolOutput[];
      toolCallCount: number;
    }>
  | Readonly<{ outcome: "stale" }>;

/** What the OpenAI adapter is handed as `request.tools`: the tool
 * definitions plus the one entry point it drives once per round. */
export type SourcingChatToolSet = Readonly<{
  definitions: readonly SourcingChatToolDefinition[];
  executeRound: (
    calls: readonly SourcingChatToolCall[],
  ) => Promise<SourcingChatToolExecutorResult>;
}>;

/** The two worker-only doors `private.record_sourcing_chat_turn_progress`
 * and `private.admit_sourcing_chat_lookup` adapt to. Both take the exact
 * job/claim fence explicitly, since the executor is constructed once per
 * attempt and this keeps it a thin adapter over the real `SourcingChatTurnPort`. */
export type SourcingChatToolExecutorPort = Readonly<{
  readonly admitSourcingChatLookup: (
    command: Readonly<{
      claimToken: string;
      endpoint: "autocomplete" | "identify";
      jobId: string;
    }>,
  ) => Promise<
    Readonly<{ outcome: "admitted" | "not_found" | "stale" | "waiting" }>
  >;
  readonly recordSourcingChatTurnProgress: (
    command: Readonly<{
      claimToken: string;
      jobId: string;
      progressDetail: string | null;
      progressLabel: "drafting_filters" | "looking_up";
      toolCallCount: number;
    }>,
  ) => Promise<Readonly<{ outcome: "not_found" | "recorded" | "stale" }>>;
}>;

export interface SourcingChatToolExecutor {
  /** Snapshot at call time: id -> the tool's own canonical name for it. */
  readonly groundedCompanies: () => ReadonlyMap<number, string>;
  /** True once a progress write or gate admission reported the claim is no
   * longer authoritative -- another attempt has taken over this job. */
  readonly isStale: () => boolean;
  readonly toolCallCount: () => number;
  readonly toolSet: SourcingChatToolSet;
}

const maximumProgressDetailLength = 120;

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function dedupedQueries(queries: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const query of queries) {
    const normalized = query.normalize("NFC");
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function boundedProgressDetail(names: readonly string[]): string {
  const label = names.join(", ");
  if (label.length <= maximumProgressDetailLength) return label;
  // Cut on a code point boundary and leave room for the ellipsis.
  return `${[...label].slice(0, maximumProgressDetailLength - 3).join("")}...`;
}

/** A tool result the model reads next round; never an instruction. */
function toolResultText(body: unknown): string {
  return JSON.stringify({ untrustedToolResult: body });
}

export function createSourcingChatToolExecutor(config: {
  readonly claim: Readonly<{ claimToken: string; jobId: string }>;
  readonly clock: Readonly<{ now: () => Date }>;
  readonly port: SourcingChatToolExecutorPort;
  readonly resolve: SourcingResolvePort;
}): SourcingChatToolExecutor {
  const groundedCompanies = new Map<number, string>();
  let toolCallCount = 0;
  let queriesUsedThisTurn = 0;
  let stale = false;

  function callContext(): SourcingResolveCallContext {
    // The Crust adapters themselves cap at ten seconds regardless; this just
    // gives every call in a round the same fixed, short budget rather than
    // threading the OpenAI adapter's own remaining-time budget through here.
    return Object.freeze({
      correlationId: config.claim.jobId,
      deadline: new Date(config.clock.now().getTime() + 10_000),
    });
  }

  async function admit(
    endpoint: "autocomplete" | "identify",
  ): Promise<"admitted" | "stale" | "unavailable"> {
    const admission = await config.port.admitSourcingChatLookup({
      claimToken: config.claim.claimToken,
      endpoint,
      jobId: config.claim.jobId,
    });
    if (admission.outcome === "not_found" || admission.outcome === "stale") {
      return "stale";
    }
    return admission.outcome === "admitted" ? "admitted" : "unavailable";
  }

  /** Resolve one `{kind, queries}` call. Returns `null` on a stale admission
   * or progress write, which aborts the whole round and turn. */
  async function resolveOneCall(
    kind: SourcingResolveKind,
    queries: readonly string[],
  ): Promise<string | null> {
    if (kind === "company") {
      const admission = await admit("identify");
      if (admission === "stale") return null;
      if (admission !== "admitted") {
        return toolResultText({ status: "unavailable" });
      }
      const outcome = await config.resolve.resolveCompanies(
        queries,
        callContext(),
      );
      if (outcome.outcome !== "answered") {
        return toolResultText({ status: "unavailable" });
      }
      for (const result of outcome.results) {
        for (const match of result.matches) {
          groundedCompanies.set(match.companyId, match.name);
        }
      }
      return toolResultText({
        results: outcome.results.map((result) => ({
          matches: result.matches.map((match) => ({
            companyId: match.companyId,
            confidence: match.confidence,
            domain: match.domain,
            name: match.name,
          })),
          query: result.query,
        })),
      });
    }

    const results: Array<
      Readonly<{
        fields: readonly Readonly<{
          field: string;
          suggestions: readonly string[];
        }>[];
        query: string;
      }>
    > = [];
    for (const query of queries) {
      const admission = await admit("autocomplete");
      if (admission === "stale") return null;
      if (admission !== "admitted") {
        results.push(Object.freeze({ fields: [], query }));
        continue;
      }
      const outcome = await config.resolve.suggestValues(
        kind,
        query,
        callContext(),
      );
      results.push(
        Object.freeze({
          fields: outcome.outcome === "answered" ? outcome.results : [],
          query,
        }),
      );
    }
    return toolResultText({ results });
  }

  async function recordProgress(
    progress: Readonly<{
      progressDetail: string | null;
      progressLabel: "drafting_filters" | "looking_up";
    }>,
  ): Promise<boolean> {
    const result = await config.port.recordSourcingChatTurnProgress({
      claimToken: config.claim.claimToken,
      jobId: config.claim.jobId,
      progressDetail: progress.progressDetail,
      progressLabel: progress.progressLabel,
      toolCallCount,
    });
    return result.outcome === "recorded";
  }

  async function executeRound(
    calls: readonly SourcingChatToolCall[],
  ): Promise<SourcingChatToolExecutorResult> {
    if (stale) return Object.freeze({ outcome: "stale" as const });
    if (calls.length === 0) {
      return Object.freeze({
        outcome: "completed" as const,
        outputs: Object.freeze([]),
        toolCallCount,
      });
    }

    const roundQueryNames = dedupedQueries(
      calls.flatMap((call) => {
        const parsed = resolveToolArgumentsSchema.safeParse(
          safeJsonParse(call.rawArguments),
        );
        return parsed.success ? parsed.data.queries : [];
      }),
    );
    if (roundQueryNames.length > 0) {
      const recorded = await recordProgress({
        progressDetail: boundedProgressDetail(roundQueryNames),
        progressLabel: "looking_up",
      });
      if (!recorded) {
        stale = true;
        return Object.freeze({ outcome: "stale" as const });
      }
    }

    const outputs: SourcingChatToolOutput[] = [];
    for (const call of calls) {
      if (toolCallCount >= sourcingChatToolMaximumCallsPerTurn) {
        outputs.push({
          callId: call.callId,
          output: toolResultText({ status: "cap_reached" }),
        });
        continue;
      }
      toolCallCount += 1;

      const parsedArguments = resolveToolArgumentsSchema.safeParse(
        safeJsonParse(call.rawArguments),
      );
      if (!parsedArguments.success) {
        outputs.push({
          callId: call.callId,
          output: toolResultText({ status: "invalid_arguments" }),
        });
        continue;
      }

      const queries = dedupedQueries(parsedArguments.data.queries);
      if (
        queriesUsedThisTurn + queries.length >
        sourcingChatToolMaximumQueriesPerTurn
      ) {
        outputs.push({
          callId: call.callId,
          output: toolResultText({ status: "cap_reached" }),
        });
        continue;
      }
      queriesUsedThisTurn += queries.length;

      const output = await resolveOneCall(parsedArguments.data.kind, queries);
      if (output === null) {
        stale = true;
        return Object.freeze({ outcome: "stale" as const });
      }
      outputs.push({ callId: call.callId, output });
    }

    const recorded = await recordProgress({
      progressDetail: null,
      progressLabel: "drafting_filters",
    });
    if (!recorded) {
      stale = true;
      return Object.freeze({ outcome: "stale" as const });
    }

    return Object.freeze({
      outcome: "completed" as const,
      outputs: Object.freeze(outputs),
      toolCallCount,
    });
  }

  const toolSet: SourcingChatToolSet = Object.freeze({
    definitions: Object.freeze([
      Object.freeze({
        description:
          "Resolve a named company, school, title, location, skill, industry or investor to this dataset's exact value(s) before using it in a filter or ranking criterion. Never invent an id or exact value.",
        name: resolveToolName,
        parameters: resolveToolJsonSchema as unknown as Record<string, unknown>,
        strict: true as const,
      }),
    ]),
    executeRound,
  });

  return Object.freeze({
    groundedCompanies: () => new Map(groundedCompanies),
    isStale: () => stale,
    toolCallCount: () => toolCallCount,
    toolSet,
  });
}
