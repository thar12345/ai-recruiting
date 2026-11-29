import type {
  BeginContextExtractionWindowPortResult,
  CompleteContextItemExtractionPortResult,
  ContextItemExtractionPort,
  ContextItemExtractorOutcome,
  ContextItemExtractorPort,
  DeadLetterContextItemExtractionPortResult,
  RecordContextExtractionWindowCommand,
  RecordContextExtractionWindowPortResult,
  RequeueContextItemExtractionsResult,
  RetryContextItemExtractionResult,
  StartContextItemExtractionPortResult,
} from "@provena/application";
import {
  contextExtractionDailyCallCeilingPerCompany,
  type GroundedContextFact,
} from "@provena/domain";

import { syntheticModelUsage } from "./model-usage.ts";

type ExtractorRequest = Parameters<ContextItemExtractorPort["extract"]>[0];

export type ContextItemExtractorScript =
  | ContextItemExtractorOutcome
  | Error
  | ((
      request: ExtractorRequest,
    ) => ContextItemExtractorOutcome | Promise<ContextItemExtractorOutcome>);

/** A succeeded model answer carrying the given facts and synthetic usage. */
export function extractionAnswer(
  facts: readonly unknown[],
  overrides: Partial<
    Extract<ContextItemExtractorOutcome, { outcome: "succeeded" }>
  > = {},
): ContextItemExtractorOutcome {
  return Object.freeze({
    outcome: "succeeded" as const,
    output: { facts },
    inputTokenCount: 4_000,
    outputTokenCount: 300,
    usage: syntheticModelUsage(4_000, 300),
    providerResponseId: "resp_synthetic_extraction",
    ...overrides,
  });
}

/**
 * A scripted model for the extraction: each call takes the next entry, records its request, and
 * either answers, throws or computes the answer from the request. Running out of entries fails the
 * test instead of inventing an answer.
 */
export class FakeContextItemExtractor implements ContextItemExtractorPort {
  readonly requests: ExtractorRequest[] = [];
  private readonly script: ContextItemExtractorScript[];

  constructor(script: readonly ContextItemExtractorScript[]) {
    this.script = [...script];
  }

  readonly extract = async (
    request: ExtractorRequest,
  ): Promise<ContextItemExtractorOutcome> => {
    this.requests.push(request);
    const next = this.script.shift();
    if (next === undefined)
      throw new Error("The fake extractor has no scripted answer left.");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(request) : next;
  };
}

export type FakeExtractionItem = Readonly<{
  itemId: string;
  companyId: string;
  /** The Role of a Role item, null for a Company item. */
  roleId: string | null;
  kind: string;
  title: string;
  segments: readonly string[];
  /** The Roles a Company item may name, or the Role of a Role item. */
  roles: readonly Readonly<{ id: string; title: string }>[];
  /** First and last segment of each window, from 1. */
  windows: readonly (readonly [number, number])[];
}>;

type Attempt = {
  extractionId: string;
  attemptNumber: number;
  status: "extracting" | "extracted" | "extraction_failed" | "cancelled";
  errorCode: string | null;
  runId: string;
  leaseLive: boolean;
  windows: {
    status: "pending" | "running" | "recorded";
    attemptCount: number;
    factsReturned: number;
    factsKept: number;
    aiRunId: string | null;
  }[];
  facts: GroundedContextFact[];
  builds: (string | null)[];
};

export type FakeExtractionCall = Readonly<{
  door: string;
  runId: string | null;
}>;

function uuid(prefix: number, counter: number): string {
  return `${prefix.toString(16).padStart(8, "0")}-0000-4000-8000-${counter.toString().padStart(12, "0")}`;
}

/**
 * An in-memory stand-in for the extraction doors that keeps their outcomes and fences: one attempt
 * per item, a run id that holds it, windows that are begun, recorded or retried, redaction that
 * cancels the attempt and drops its facts, a daily call ceiling and the Brain requests a completion
 * makes. It does not repeat the SQL's fact check; the application's grounding runs before it.
 */
export class FakeContextItemExtractionStore implements ContextItemExtractionPort {
  readonly calls: FakeExtractionCall[] = [];
  readonly recorded: RecordContextExtractionWindowCommand[] = [];
  readonly attempts = new Map<string, Attempt>();
  readonly redacted = new Set<string>();
  readonly requeueAnswer: { value: RequeueContextItemExtractionsResult } = {
    value: {
      outcome: "requeued",
      queuedCount: 0,
      redispatchedCount: 0,
      hasMore: false,
    },
  };
  retryAnswer: RetryContextItemExtractionResult = { outcome: "not_found" };
  dailyCalls = 0;
  ceiling = contextExtractionDailyCallCeilingPerCompany;
  private readonly items = new Map<string, FakeExtractionItem>();
  private counter = 0;

  constructor(items: readonly FakeExtractionItem[]) {
    for (const item of items) this.items.set(item.itemId, item);
  }

  /** The item's text is removed, as a Member removing it does. */
  redact(itemId: string): void {
    this.redacted.add(itemId);
  }

  /** The lease of the attempt lapses, so another run may take it. */
  expireLease(itemId: string): void {
    const attempt = this.attempts.get(itemId);
    if (attempt !== undefined) attempt.leaseLive = false;
  }

  attemptOf(itemId: string): Attempt | undefined {
    return this.attempts.get(itemId);
  }

  private next(prefix: number): string {
    this.counter += 1;
    return uuid(prefix, this.counter);
  }

  private find(extractionId: string): [FakeExtractionItem, Attempt] | null {
    for (const [itemId, attempt] of this.attempts) {
      if (attempt.extractionId === extractionId)
        return [this.items.get(itemId)!, attempt];
    }
    return null;
  }

  private end(
    attempt: Attempt,
    status: "extraction_failed" | "cancelled",
    errorCode: string,
  ): void {
    attempt.status = status;
    attempt.errorCode = errorCode;
    attempt.facts = [];
    attempt.leaseLive = false;
  }

  private log(door: string, runId: string | null): void {
    this.calls.push({ door, runId });
  }

  startContextItemExtraction: ContextItemExtractionPort["startContextItemExtraction"] =
    async (command): Promise<StartContextItemExtractionPortResult> => {
      this.log("start", command.workflowRunId);
      const item = this.items.get(command.itemId);
      if (item === undefined) return { outcome: "not_found" };
      let attempt = this.attempts.get(item.itemId);
      if (this.redacted.has(item.itemId)) {
        if (attempt?.status === "extracting")
          this.end(attempt, "cancelled", "item_unavailable");
        return { outcome: "not_extractable" };
      }
      if (attempt === undefined) {
        attempt = {
          extractionId: this.next(0x1000),
          attemptNumber: 1,
          status: "extracting",
          errorCode: null,
          runId: command.workflowRunId,
          leaseLive: true,
          windows: item.windows.map(() => ({
            status: "pending" as const,
            attemptCount: 0,
            factsReturned: 0,
            factsKept: 0,
            aiRunId: null,
          })),
          facts: [],
          builds: [],
        };
        this.attempts.set(item.itemId, attempt);
      } else if (attempt.status === "extracted") {
        return {
          outcome: "already_extracted",
          extractionId: attempt.extractionId,
        };
      } else if (attempt.status !== "extracting") {
        return { outcome: "already_ended", extractionId: attempt.extractionId };
      } else if (attempt.runId !== command.workflowRunId) {
        if (attempt.leaseLive)
          return { outcome: "busy", retryAt: "2026-11-29T20:05:00.000000Z" };
        attempt.runId = command.workflowRunId;
        attempt.leaseLive = true;
      }
      return {
        outcome: "claimed",
        extractionId: attempt.extractionId,
        attemptNumber: attempt.attemptNumber,
        windowCount: attempt.windows.length,
      };
    };

  beginContextExtractionWindow: ContextItemExtractionPort["beginContextExtractionWindow"] =
    async (command): Promise<BeginContextExtractionWindowPortResult> => {
      this.log("begin", command.workflowRunId);
      const found = this.find(command.extractionId);
      if (found === null) return { outcome: "not_found" };
      const [item, attempt] = found;
      const window = attempt.windows[command.windowNumber - 1];
      if (window === undefined) return { outcome: "not_found" };
      if (
        attempt.status !== "extracting" ||
        attempt.runId !== command.workflowRunId
      )
        return { outcome: "stale" };
      if (this.redacted.has(item.itemId)) {
        this.end(attempt, "cancelled", "item_unavailable");
        return { outcome: "item_unavailable" };
      }
      if (window.status === "recorded")
        return {
          outcome: "already_recorded",
          factsReturned: window.factsReturned,
          factsKept: window.factsKept,
        };
      if (window.attemptCount >= 6) {
        this.end(attempt, "extraction_failed", "window_attempts_exhausted");
        return { outcome: "failed" };
      }
      if (this.dailyCalls >= this.ceiling) {
        this.end(attempt, "extraction_failed", "spend_ceiling_reached");
        return { outcome: "spend_ceiling_reached" };
      }
      this.dailyCalls += 1;
      window.attemptCount += 1;
      window.status = "running";
      window.aiRunId = this.next(0x2000);
      const [first, last] = item.windows[command.windowNumber - 1]!;
      return {
        outcome: "begun",
        aiRunId: window.aiRunId,
        model: "gpt-5.6-luna",
        reasoningEffort: "low",
        promptTemplate: "Reviewed synthetic template.",
        outputSchema: { type: "object" },
        item: {
          kind: item.kind,
          title: item.title,
          scope: item.roleId === null ? "company" : "role",
        },
        roles: item.roles.map((role) => ({ id: role.id, title: role.title })),
        segments: item.segments
          .map((text, index) => ({ position: index + 1, text }))
          .filter(({ position }) => position >= first && position <= last),
      };
    };

  recordContextExtractionWindow: ContextItemExtractionPort["recordContextExtractionWindow"] =
    async (command): Promise<RecordContextExtractionWindowPortResult> => {
      this.log("record", command.workflowRunId);
      this.recorded.push(command);
      const found = this.find(command.extractionId);
      if (found === null) return { outcome: "not_found" };
      const [item, attempt] = found;
      const window = attempt.windows[command.windowNumber - 1];
      if (window === undefined) return { outcome: "not_found" };
      if (
        attempt.status !== "extracting" ||
        attempt.runId !== command.workflowRunId
      )
        return { outcome: "stale" };
      if (this.redacted.has(item.itemId)) {
        this.end(attempt, "cancelled", "item_unavailable");
        return { outcome: "item_unavailable" };
      }
      if (window.status === "recorded")
        return {
          outcome: "already_recorded",
          factsReturned: window.factsReturned,
          factsKept: window.factsKept,
        };
      if (command.result.outcome === "failed") {
        if (command.result.retryable) {
          window.status = "pending";
          return { outcome: "retry" };
        }
        this.end(attempt, "extraction_failed", command.result.errorCode);
        return { outcome: "failed" };
      }
      let kept = 0;
      for (const fact of command.result.facts) {
        const key = JSON.stringify([
          fact.scope,
          fact.roleId,
          fact.sectionKey,
          fact.statement.toLowerCase(),
        ]);
        const existing = attempt.facts.find(
          (candidate) =>
            JSON.stringify([
              candidate.scope,
              candidate.roleId,
              candidate.sectionKey,
              candidate.statement.toLowerCase(),
            ]) === key,
        );
        if (existing === undefined) {
          attempt.facts.push(fact);
          kept += 1;
        }
      }
      window.status = "recorded";
      window.factsReturned = command.result.counts.returned;
      window.factsKept = kept;
      return {
        outcome: "recorded",
        factsReturned: window.factsReturned,
        factsKept: kept,
      };
    };

  completeContextItemExtraction: ContextItemExtractionPort["completeContextItemExtraction"] =
    async (command): Promise<CompleteContextItemExtractionPortResult> => {
      this.log("complete", command.workflowRunId);
      const found = this.find(command.extractionId);
      if (found === null) return { outcome: "not_found" };
      const [item, attempt] = found;
      const returned = attempt.windows.reduce(
        (total, window) => total + window.factsReturned,
        0,
      );
      if (attempt.status === "extracted")
        return {
          outcome: "replayed",
          factsReturned: returned,
          factsKept: attempt.facts.length,
          buildRequestCount: attempt.builds.length,
        };
      if (
        attempt.status !== "extracting" ||
        attempt.runId !== command.workflowRunId
      )
        return { outcome: "stale" };
      if (attempt.windows.some((window) => window.status !== "recorded"))
        return { outcome: "windows_pending" };
      if (this.redacted.has(item.itemId)) {
        this.end(attempt, "cancelled", "item_unavailable");
        return { outcome: "item_unavailable" };
      }
      attempt.status = "extracted";
      attempt.leaseLive = false;
      attempt.builds = [
        ...(attempt.facts.some((fact) => fact.scope === "company")
          ? [null]
          : []),
        ...[
          ...new Set(
            attempt.facts
              .filter((fact) => fact.scope === "role")
              .map((fact) => fact.roleId),
          ),
        ].sort(),
      ];
      return {
        outcome: "extracted",
        factsReturned: returned,
        factsKept: attempt.facts.length,
        buildRequestCount: attempt.builds.length,
      };
    };

  deadLetterContextItemExtraction: ContextItemExtractionPort["deadLetterContextItemExtraction"] =
    async (command): Promise<DeadLetterContextItemExtractionPortResult> => {
      this.log("dead_letter", command.workflowRunId);
      const item = this.items.get(command.itemId);
      if (item === undefined) return { outcome: "not_found" };
      const attempt = this.attempts.get(item.itemId);
      if (attempt === undefined) return { outcome: "not_eligible" };
      if (attempt.status !== "extracting")
        return { outcome: "replayed", extractionId: attempt.extractionId };
      if (attempt.runId !== command.workflowRunId)
        return { outcome: "not_eligible" };
      this.end(attempt, "extraction_failed", "automatic_retries_exhausted");
      return { outcome: "dead_lettered", extractionId: attempt.extractionId };
    };

  requeueContextItemExtractions: ContextItemExtractionPort["requeueContextItemExtractions"] =
    async (): Promise<RequeueContextItemExtractionsResult> => {
      this.log("requeue", null);
      return this.requeueAnswer.value;
    };

  retryContextItemExtraction: ContextItemExtractionPort["retryContextItemExtraction"] =
    async (): Promise<RetryContextItemExtractionResult> => {
      this.log("retry", null);
      return this.retryAnswer;
    };
}
