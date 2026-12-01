import type {
  BeginContextBrainCompositionPortResult,
  BeginContextExtractionWindowPortResult,
  ClaimContextBrainBuildPortResult,
  ContextBrainBuildFact,
  ContextBrainBuildPort,
  ContextBrainBuildSegment,
  ContextBrainBuildWebItem,
  ContextBrainComposerOutcome,
  ContextBrainComposerPort,
  ContextBrainVersionDocument,
  DeadLetterContextBrainBuildPortResult,
  QueueContextBrainBuildForTriggerPortResult,
  QueueDueContextBrainBuildsResult,
  RequestContextBrainBuildResult,
  RoleContextBrainBuildFact,
  SettleContextBrainBuildCommand,
  SettleContextBrainBuildPortResult,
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
  contextBrainBuildComposeAttemptsMaximum,
  contextBrainBuildSupersessionLimit,
  contextBrainCompositionDailyCallCeilingPerCompany,
  contextExtractionDailyCallCeilingPerCompany,
  type ContextBrainBuildStatus,
  type ContextBrainSection,
  type GroundedContextFact,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import { roleBrainCorpus } from "./client-context-fixtures.ts";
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

type ComposerRequest = Parameters<ContextBrainComposerPort["compose"]>[0];

export type ContextBrainComposerScript =
  | ContextBrainComposerOutcome
  | Error
  | ((
      request: ComposerRequest,
    ) => ContextBrainComposerOutcome | Promise<ContextBrainComposerOutcome>);

/** A succeeded model answer carrying the given output and synthetic usage. */
export function compositionAnswer(
  output: unknown,
  overrides: Partial<
    Extract<ContextBrainComposerOutcome, { outcome: "succeeded" }>
  > = {},
): ContextBrainComposerOutcome {
  return Object.freeze({
    outcome: "succeeded" as const,
    output,
    inputTokenCount: 6_000,
    outputTokenCount: 900,
    usage: syntheticModelUsage(6_000, 900),
    providerResponseId: "resp_synthetic_composition",
    ...overrides,
  });
}

/**
 * A scripted model for the Company Brain build: each call takes the next entry, records its request,
 * and either answers, throws or computes the answer from the request. Running out of entries fails
 * the test instead of inventing an answer.
 */
export class FakeContextBrainComposer implements ContextBrainComposerPort {
  readonly requests: ComposerRequest[] = [];
  private readonly script: ContextBrainComposerScript[];

  constructor(script: readonly ContextBrainComposerScript[]) {
    this.script = [...script];
  }

  readonly compose = async (
    request: ComposerRequest,
  ): Promise<ContextBrainComposerOutcome> => {
    this.requests.push(request);
    const next = this.script.shift();
    if (next === undefined)
      throw new Error("The fake composer has no scripted answer left.");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(request) : next;
  };
}

/**
 * What a begin reads. A Company store takes Company facts and web items; a Role store takes Role
 * facts and the Company Brain's selling points and ignores `webItems`.
 */
export type FakeBuildInputs = Readonly<{
  facts: readonly (ContextBrainBuildFact | RoleContextBrainBuildFact)[];
  webItems: readonly ContextBrainBuildWebItem[];
  sellingPoints?: readonly Readonly<{ text: string }>[];
  segments: readonly ContextBrainBuildSegment[];
  previousVersion: ContextBrainVersionDocument | null;
  lockVersion: number;
}>;

type FakeBuild = {
  buildId: string;
  status: ContextBrainBuildStatus;
  reason: string;
  requestCount: number;
  driverEventId: string;
  runId: string | null;
  attempts: number;
  errorCode: string | null;
  versionNumber: number | null;
  runIds: string[];
  seniorityBandOutcome: "proposed" | "unsupported" | null;
};

export type FakeBuildCall = Readonly<{ door: string; runId: string | null }>;

/**
 * An in-memory stand-in for the build doors of one Brain, the Company's or, with a Role id, that
 * Role's, that keeps their outcomes and fences: one queued build
 * per Brain that later triggers join, a claim that waits for extractions or another run, a begin that
 * ends the build as nothing to build or unchanged, writes one run per call and counts attempts and a
 * daily ceiling, and a settle that prices nothing but answers as the real door does: stale for another
 * run, retry for a failure that can be retried, superseded when a newer build is queued, unchanged
 * for the live content and published otherwise. It does not repeat the store's evidence check; the
 * application's grounding runs before it.
 */
export class FakeContextBrainBuildStore implements ContextBrainBuildPort {
  readonly calls: FakeBuildCall[] = [];
  readonly settled: SettleContextBrainBuildCommand[] = [];
  readonly builds = new Map<string, FakeBuild>();
  readonly published: {
    versionNumber: number;
    items: NonNullable<
      Extract<
        SettleContextBrainBuildCommand["result"],
        { outcome: "composed" }
      >["items"]
    >;
    seniorityBand: RoleBrainSeniorityBand | null;
  }[] = [];
  readonly queueDueAnswer: { value: QueueDueContextBrainBuildsResult } = {
    value: {
      outcome: "queued",
      queuedCount: 0,
      redispatchedCount: 0,
      expiredCount: 0,
      hasMore: false,
    },
  };
  requestAnswer: RequestContextBrainBuildResult = { outcome: "not_found" };
  /** How many claims answer waiting before one succeeds, as an extraction still running would. */
  waitingClaims = 0;
  /** How many claims answer busy after that. */
  busyClaims = 0;
  /** The sections the next begin splits into one call each, or null for a single call. */
  bySections: readonly ContextBrainSection[] | null = null;
  /** An archived Role: the queue answers role_archived and a claim ends the build as role_unavailable. */
  roleArchived = false;
  /** When set, a begin whose input is the one the live version came from ends unchanged. */
  unchangedWithLiveVersion = false;
  dailyCalls = 0;
  ceiling = contextBrainCompositionDailyCallCeilingPerCompany;
  supersededInARow = 0;
  private liveContent: string | null = null;
  private versionCount = 0;
  private counter: number;
  private inputs: FakeBuildInputs;

  /**
   * `roleId` makes this the Brain of that Role; `idSeed` keeps the ids of two stores of one test
   * apart.
   */
  constructor(
    private readonly companyId: string,
    inputs: FakeBuildInputs,
    private readonly roleId: string | null = null,
    idSeed = 0,
  ) {
    this.inputs = inputs;
    this.counter = idSeed;
  }

  /** Whether this store holds the build, so a router can send a door call to the right Brain. */
  owns(buildId: string): boolean {
    return this.builds.has(buildId);
  }

  holdsRole(roleId: string | null): boolean {
    return roleId === this.roleId;
  }

  /** Whether the event drives one of this store's builds, or the run of a composing one is its. */
  drivesEvent(eventId: string): boolean {
    return [...this.builds.values()].some(
      (build) => build.driverEventId === eventId,
    );
  }

  /** What the live Brain's last build said about the seniority band, for a test to assert. */
  bandOutcomeOf(buildId: string): "proposed" | "unsupported" | null {
    return this.builds.get(buildId)?.seniorityBandOutcome ?? null;
  }

  /** What the next begin reads, as a changed fact or removed item would change it. */
  setInputs(inputs: FakeBuildInputs): void {
    this.inputs = inputs;
  }

  /** A trigger that arrives while a build composes queues a newer one. */
  queueNewerBuild(reason = "extraction_finished"): string {
    const build = this.newBuild(reason);
    return build.buildId;
  }

  private next(prefix: number): string {
    this.counter += 1;
    return uuid(prefix, this.counter);
  }

  private log(door: string, runId: string | null): void {
    this.calls.push({ door, runId });
  }

  private newBuild(reason: string): FakeBuild {
    const build: FakeBuild = {
      buildId: this.next(0x3000),
      status: "queued",
      reason,
      requestCount: 1,
      driverEventId: this.next(0x3100),
      runId: null,
      attempts: 0,
      errorCode: null,
      versionNumber: null,
      runIds: [],
      seniorityBandOutcome: null,
    };
    this.builds.set(build.buildId, build);
    return build;
  }

  private queued(): FakeBuild | undefined {
    return [...this.builds.values()].find((build) => build.status === "queued");
  }

  private end(
    build: FakeBuild,
    status: ContextBrainBuildStatus,
    errorCode: string | null = null,
  ): void {
    build.status = status;
    build.errorCode = errorCode;
    build.runId = null;
  }

  statusOf(buildId: string): string | undefined {
    const build = this.builds.get(buildId);
    return build === undefined
      ? undefined
      : `${build.status}:${build.errorCode ?? "-"}`;
  }

  queueContextBrainBuildForTrigger: ContextBrainBuildPort["queueContextBrainBuildForTrigger"] =
    async (command): Promise<QueueContextBrainBuildForTriggerPortResult> => {
      this.log("queue", null);
      if (command.companyId !== this.companyId) return { outcome: "not_found" };
      if (command.roleId !== this.roleId) return { outcome: "not_found" };
      if (command.trigger === "compose_requested") {
        const build = this.builds.get(command.recordId);
        if (build === undefined) return { outcome: "not_found" };
        if (build.status !== "queued" && build.status !== "composing")
          return { outcome: "already_settled", buildId: build.buildId };
        return {
          outcome:
            build.status === "queued" &&
            build.driverEventId === command.outboxEventId
              ? "queued"
              : "coalesced",
          buildId: build.buildId,
        };
      }
      if (this.roleArchived) return { outcome: "role_archived" };
      const queued = this.queued();
      if (queued !== undefined) {
        queued.requestCount += 1;
        return { outcome: "coalesced", buildId: queued.buildId };
      }
      const build = this.newBuild(command.trigger);
      build.driverEventId = command.outboxEventId;
      return { outcome: "queued", buildId: build.buildId };
    };

  claimContextBrainBuild: ContextBrainBuildPort["claimContextBrainBuild"] =
    async (command): Promise<ClaimContextBrainBuildPortResult> => {
      this.log("claim", command.workflowRunId);
      const build = this.builds.get(command.buildId);
      if (build === undefined) return { outcome: "not_found" };
      if (build.status !== "queued" && build.status !== "composing")
        return {
          outcome: "already_settled",
          buildId: build.buildId,
          status: build.status,
        };
      if (this.roleArchived) {
        this.end(build, "failed", "role_unavailable");
        return { outcome: "role_unavailable", buildId: build.buildId };
      }
      if (build.status === "composing") {
        if (build.runId !== command.workflowRunId)
          return { outcome: "busy", retryAt: "2026-11-29T20:10:00.000000Z" };
        return { outcome: "claimed", buildId: build.buildId };
      }
      if (this.waitingClaims > 0) {
        this.waitingClaims -= 1;
        return { outcome: "waiting", retryAt: "2026-11-29T20:01:00.000000Z" };
      }
      if (this.busyClaims > 0) {
        this.busyClaims -= 1;
        return { outcome: "busy", retryAt: "2026-11-29T20:02:00.000000Z" };
      }
      build.status = "composing";
      build.runId = command.workflowRunId;
      return { outcome: "claimed", buildId: build.buildId };
    };

  beginContextBrainComposition: ContextBrainBuildPort["beginContextBrainComposition"] =
    async (command): Promise<BeginContextBrainCompositionPortResult> => {
      this.log("begin", command.workflowRunId);
      const build = this.builds.get(command.buildId);
      if (build === undefined) return { outcome: "not_found" };
      if (build.status !== "composing" || build.runId !== command.workflowRunId)
        return { outcome: "stale" };
      if (build.attempts >= contextBrainBuildComposeAttemptsMaximum) {
        this.end(build, "failed", "compose_attempts_exhausted");
        return { outcome: "failed", errorCode: "compose_attempts_exhausted" };
      }
      if (this.roleArchived) {
        this.end(build, "failed", "role_unavailable");
        return { outcome: "failed", errorCode: "role_unavailable" };
      }
      if (
        this.inputs.facts.length === 0 &&
        (this.roleId !== null || this.inputs.webItems.length === 0)
      ) {
        this.end(build, "nothing_to_build");
        return { outcome: "nothing_to_build" };
      }
      if (
        this.unchangedWithLiveVersion &&
        build.reason !== "member_request" &&
        this.liveContent !== null
      ) {
        this.end(build, "unchanged");
        build.versionNumber = this.versionCount;
        return {
          outcome: "unchanged",
          versionId: this.next(0x4000),
          versionNumber: this.versionCount,
        };
      }
      const sections = this.bySections ?? [null];
      if (this.dailyCalls + sections.length > this.ceiling) {
        this.end(build, "failed", "spend_ceiling_reached");
        return { outcome: "failed", errorCode: "spend_ceiling_reached" };
      }
      this.dailyCalls += sections.length;
      build.attempts += 1;
      const runs = sections.map((sectionKey) => ({
        aiRunId: this.next(0x2100),
        sectionKey,
      }));
      build.runIds.push(...runs.map((run) => run.aiRunId));
      const common = {
        outcome: "begun" as const,
        lockVersion: this.inputs.lockVersion,
        path:
          this.bySections === null
            ? ("single" as const)
            : ("by_section" as const),
        runs,
        prompt: {
          versionId: this.next(0x5000),
          model: "gpt-5.6-luna",
          reasoningEffort: "medium",
          template: "Reviewed synthetic template.",
          outputSchema: { type: "object" },
        },
        previousVersion: this.inputs.previousVersion,
        segments: this.inputs.segments,
      };
      if (this.roleId !== null)
        return {
          ...common,
          scope: "role" as const,
          facts: this.inputs.facts as readonly RoleContextBrainBuildFact[],
          sellingPoints: this.inputs.sellingPoints ?? [],
        };
      return {
        ...common,
        facts: this.inputs.facts as readonly ContextBrainBuildFact[],
        webItems: this.inputs.webItems,
      };
    };

  settleContextBrainBuild: ContextBrainBuildPort["settleContextBrainBuild"] =
    async (command): Promise<SettleContextBrainBuildPortResult> => {
      this.log("settle", command.workflowRunId);
      this.settled.push(command);
      const build = this.builds.get(command.buildId);
      if (build === undefined) return { outcome: "not_found" };
      if (build.status !== "composing" || build.runId !== command.workflowRunId)
        return { outcome: "stale" };
      if (command.result.outcome === "failed") {
        if (command.result.retryable) return { outcome: "retry" };
        this.end(build, "failed", command.result.errorCode);
        return { outcome: "failed", errorCode: command.result.errorCode };
      }
      if (command.result.counts.kept === 0 || command.result.items === null) {
        this.end(build, "failed", "no_grounded_items");
        return { outcome: "failed", errorCode: "no_grounded_items" };
      }
      if (
        this.queued() !== undefined &&
        this.supersededInARow < contextBrainBuildSupersessionLimit
      ) {
        this.supersededInARow += 1;
        this.end(build, "superseded");
        return { outcome: "superseded" };
      }
      this.supersededInARow = 0;
      const content = JSON.stringify(command.result.items);
      if (content === this.liveContent) {
        this.end(build, "unchanged");
        build.versionNumber = this.versionCount;
        return {
          outcome: "unchanged",
          versionId: this.next(0x4000),
          versionNumber: this.versionCount,
        };
      }
      this.liveContent = content;
      this.versionCount += 1;
      this.published.push({
        versionNumber: this.versionCount,
        items: command.result.items,
        seniorityBand: command.result.seniorityBand,
      });
      if (this.roleId !== null)
        build.seniorityBandOutcome =
          command.result.seniorityBand === null ? "unsupported" : "proposed";
      this.end(build, "published");
      build.versionNumber = this.versionCount;
      return {
        outcome: "published",
        versionId: this.next(0x4000),
        versionNumber: this.versionCount,
      };
    };

  deadLetterContextBrainBuild: ContextBrainBuildPort["deadLetterContextBrainBuild"] =
    async (command): Promise<DeadLetterContextBrainBuildPortResult> => {
      this.log("dead_letter", command.workflowRunId);
      const build = [...this.builds.values()].find(
        (candidate) =>
          (candidate.status === "composing" &&
            candidate.runId === command.workflowRunId) ||
          candidate.driverEventId === command.outboxEventId,
      );
      if (build === undefined) return { outcome: "not_eligible" };
      if (build.status !== "queued" && build.status !== "composing")
        return { outcome: "replayed", buildId: build.buildId };
      if (build.status === "composing" && build.runId !== command.workflowRunId)
        return { outcome: "not_eligible" };
      this.end(build, "failed", "automatic_retries_exhausted");
      return { outcome: "dead_lettered", buildId: build.buildId };
    };

  queueDueContextBrainBuilds: ContextBrainBuildPort["queueDueContextBrainBuilds"] =
    async (): Promise<QueueDueContextBrainBuildsResult> => {
      this.log("queue_due", null);
      return this.queueDueAnswer.value;
    };

  requestContextBrainBuild: ContextBrainBuildPort["requestContextBrainBuild"] =
    async (): Promise<RequestContextBrainBuildResult> => {
      this.log("request", null);
      return this.requestAnswer;
    };
}

/**
 * Sends each door call to the Brain it is for, so one run can build a Company Brain and a Role Brain
 * of the same Company against stores that each keep their own queued build. A trigger goes by its
 * `roleId`, every other door by the build it names; the sweep and the Member request go to the
 * first store.
 */
export class FakeContextBrainBuildRouter implements ContextBrainBuildPort {
  constructor(private readonly stores: readonly FakeContextBrainBuildStore[]) {
    if (stores.length === 0) throw new Error("A router needs a store.");
  }

  private forBuild(buildId: string): FakeContextBrainBuildStore {
    return this.stores.find((store) => store.owns(buildId)) ?? this.stores[0]!;
  }

  queueContextBrainBuildForTrigger: ContextBrainBuildPort["queueContextBrainBuildForTrigger"] =
    async (command) => {
      const store =
        command.trigger === "compose_requested"
          ? this.forBuild(command.recordId)
          : (this.stores.find((candidate) =>
              candidate.holdsRole(command.roleId),
            ) ?? this.stores[0]!);
      return store.queueContextBrainBuildForTrigger(command);
    };

  claimContextBrainBuild: ContextBrainBuildPort["claimContextBrainBuild"] =
    async (command) =>
      this.forBuild(command.buildId).claimContextBrainBuild(command);

  beginContextBrainComposition: ContextBrainBuildPort["beginContextBrainComposition"] =
    async (command) =>
      this.forBuild(command.buildId).beginContextBrainComposition(command);

  settleContextBrainBuild: ContextBrainBuildPort["settleContextBrainBuild"] =
    async (command) =>
      this.forBuild(command.buildId).settleContextBrainBuild(command);

  deadLetterContextBrainBuild: ContextBrainBuildPort["deadLetterContextBrainBuild"] =
    async (command) => {
      const store =
        this.stores.find((candidate) =>
          candidate.drivesEvent(command.outboxEventId),
        ) ?? this.stores[0]!;
      return store.deadLetterContextBrainBuild(command);
    };

  queueDueContextBrainBuilds: ContextBrainBuildPort["queueDueContextBrainBuilds"] =
    async (command) => this.stores[0]!.queueDueContextBrainBuilds(command);

  requestContextBrainBuild: ContextBrainBuildPort["requestContextBrainBuild"] =
    async (actor, command) =>
      this.stores[0]!.requestContextBrainBuild(actor, command);
}

/**
 * One Role of `roleBrainCorpus` as the begin door would hand it to the build: every fact of its
 * documents with the item kind and date of the document it came from, the segments the quotes cite
 * and the Company's selling point as background. `datedOn` replaces the date of a document by its
 * key, so a test can make a job description newer than the transcript.
 */
export function roleCorpusBuildInputs(
  roleKey: (typeof roleBrainCorpus.roles)[number]["key"],
  options: Readonly<{ datedOn?: Readonly<Record<string, string>> }> = {},
): FakeBuildInputs {
  const role = roleBrainCorpus.roles.find(
    (candidate) => candidate.key === roleKey,
  );
  if (role === undefined) throw new Error("Unknown corpus Role.");
  const facts: RoleContextBrainBuildFact[] = [];
  const segments: ContextBrainBuildSegment[] = [];
  role.documents.forEach((document, documentIndex) => {
    const itemId = uuid(0x110, documentIndex + 1);
    document.segments.forEach((text, index) =>
      segments.push({
        contextItemId: itemId,
        segmentPosition: index + 1,
        text,
      }),
    );
    for (const fact of document.facts)
      facts.push({
        id: uuid(0x210, facts.length + 1),
        sectionKey: fact.section,
        subject: "organisation",
        statement: fact.statement,
        itemId,
        itemKind: document.kind,
        sourceGroup: "role_intake",
        datedOn: options.datedOn?.[document.key] ?? document.datedOn,
        quotes: [{ segmentPosition: fact.segment, quote: fact.quote }],
      });
  });
  return {
    facts,
    webItems: [],
    sellingPoints: [{ text: roleBrainCorpus.companySellingPoint }],
    segments,
    previousVersion: null,
    lockVersion: 0,
  };
}
