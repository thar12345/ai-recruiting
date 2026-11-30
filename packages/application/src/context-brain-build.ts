import {
  contextBrainCompositionOutputSchema,
  contextBrainCompositionSchemaVersion,
} from "@provena/contracts";
import {
  buildContextBrainCompositionDraft,
  carriedContextBrainItems,
  contextBrainCompanySections,
  contextBrainBuildSweepBatchMaximum,
  contextBrainSegmentKey,
  type AiRunCost,
  type ContextBrainBuildErrorCode,
  type ContextBrainBuildStatus,
  type ContextBrainCompanySection,
  type ContextBrainCompositionCallOutput,
  type ContextBrainCompositionFact,
  type ContextBrainCompositionPath,
  type ContextBrainCompositionPreviousItem,
  type ContextBrainCompositionProposal,
  type ContextBrainCompositionWebItem,
  type GroundedContextBrainItem,
  type ModelUsage,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "./ai-run-cost.ts";
import {
  prepareComposedContextBrainVersion,
  type ContextBrainSectionState,
  type ContextBrainVersionDocument,
} from "./context-brain.ts";
import type { OutreachActor } from "./outreach-sending.ts";

/**
 * The build of the Company Brain. A build reads the checked facts of the client's own items, the
 * items of the current app's Company Brain (the web research) and the live version; a model proposes
 * items that cite facts and web items by reference; code turns the references into evidence, drops
 * what does not resolve, applies the preference rules and publishes through the Brain store in the
 * transaction that settles the build. Everything these commands return is an outcome name, an id or
 * a count: facts, quotes, web text and item text stay inside the step that composes.
 */

/** Why one model call failed: a provider code, no key, or an answer that is not the contract. */
export type ContextBrainCompositionCallErrorCode = Extract<
  ContextBrainBuildErrorCode,
  | "configuration_unavailable"
  | "context_brain_composition_output_invalid"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_incomplete"
  | "provider_permission_denied"
  | "provider_rate_limited"
  | "provider_refused"
  | "provider_timeout"
  | "provider_unavailable"
  | "provider_unknown_failure"
>;

export type QueueContextBrainBuildTrigger =
  "extraction_finished" | "item_removed" | "compose_requested";

export type QueueContextBrainBuildForTriggerPortResult =
  | Readonly<{
      outcome: "queued" | "coalesced" | "already_settled";
      buildId: string;
    }>
  | Readonly<{
      outcome:
        | "role_scope_unsupported"
        | "company_archived"
        | "not_found"
        | "invalid_request";
    }>;

export type ClaimContextBrainBuildPortResult =
  | Readonly<{ outcome: "claimed"; buildId: string }>
  | Readonly<{
      /** Another build or run holds the Brain, or an extraction is still running, until this time. */
      outcome: "busy" | "waiting";
      retryAt: string;
    }>
  | Readonly<{
      outcome: "already_settled";
      buildId: string;
      status: ContextBrainBuildStatus;
    }>
  | Readonly<{ outcome: "company_unavailable"; buildId: string }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

/** A checked fact of a client item, with the item it came from. */
export type ContextBrainBuildFact = Readonly<{
  id: string;
  sectionKey: ContextBrainCompanySection;
  subject: "organisation" | "leadership";
  statement: string;
  itemId: string;
  itemKind: string;
  sourceGroup: string;
  /** The day the item says it was written, or null. */
  datedOn: string | null;
  quotes: readonly Readonly<{ segmentPosition: number; quote: string }>[];
}>;

export type ContextBrainBuildWebItem = Readonly<{
  id: string;
  sectionKey: ContextBrainCompanySection;
  text: string;
  publishedOn: string | null;
  sources: readonly Readonly<{
    url: string;
    title: string;
    publisher: string | null;
  }>[];
}>;

export type ContextBrainBuildSegment = Readonly<{
  contextItemId: string;
  segmentPosition: number;
  /** Null when the item is no longer complete or the text was removed. */
  text: string | null;
}>;

export type ContextBrainBuildRun = Readonly<{
  aiRunId: string;
  /** The section one call is for, or null when all input goes in one call. */
  sectionKey: ContextBrainCompanySection | null;
}>;

export type BeginContextBrainCompositionPortResult =
  | Readonly<{
      outcome: "begun";
      lockVersion: number;
      path: ContextBrainCompositionPath;
      runs: readonly ContextBrainBuildRun[];
      prompt: Readonly<{
        versionId: string;
        model: string;
        reasoningEffort: string | null;
        template: string;
        outputSchema: unknown;
      }>;
      facts: readonly ContextBrainBuildFact[];
      webItems: readonly ContextBrainBuildWebItem[];
      previousVersion: ContextBrainVersionDocument | null;
      segments: readonly ContextBrainBuildSegment[];
    }>
  | Readonly<{ outcome: "nothing_to_build" }>
  | Readonly<{
      outcome: "unchanged";
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{ outcome: "failed"; errorCode: ContextBrainBuildErrorCode }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

/** One model call as the settle door takes it. */
export type SettledContextBrainRun = Readonly<{
  aiRunId: string;
  outcome: "succeeded" | "failed";
  errorCode: ContextBrainCompositionCallErrorCode | null;
  inputTokenCount: number;
  outputTokenCount: number;
  usageMeasurementStatus: "reported" | "unknown";
  providerResponseId: string | null;
  cost: AiRunCost;
}>;

export type ContextBrainCompositionCounts = Readonly<{
  proposed: number;
  kept: number;
  dropped: number;
  refused: number;
  conflicts: number;
}>;

export type SettleContextBrainBuildCommand = Readonly<{
  buildId: string;
  workflowRunId: string;
  correlationId: string;
  runs: readonly SettledContextBrainRun[];
  result:
    | Readonly<{
        outcome: "composed";
        counts: ContextBrainCompositionCounts;
        /** Null when nothing was kept. */
        sections: readonly ContextBrainSectionState[] | null;
        items: readonly GroundedContextBrainItem[] | null;
      }>
    | Readonly<{
        outcome: "failed";
        errorCode: ContextBrainCompositionCallErrorCode;
        retryable: boolean;
      }>;
}>;

export type SettleContextBrainBuildPortResult =
  | Readonly<{
      outcome: "published" | "unchanged";
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{ outcome: "failed"; errorCode: ContextBrainBuildErrorCode }>
  | Readonly<{
      outcome:
        "superseded" | "retry" | "stale" | "not_found" | "invalid_request";
    }>;

export type DeadLetterContextBrainBuildPortResult =
  | Readonly<{ outcome: "dead_lettered" | "replayed"; buildId: string }>
  | Readonly<{ outcome: "not_eligible" | "invalid_request" }>;

export type QueueDueContextBrainBuildsResult =
  | Readonly<{
      outcome: "queued";
      queuedCount: number;
      redispatchedCount: number;
      /** Composing builds whose lease had lapsed, ended as failed. */
      expiredCount: number;
      hasMore: boolean;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export type RequestContextBrainBuildResult =
  | Readonly<{ outcome: "queued"; buildId: string; outboxEventId: string }>
  | Readonly<{ outcome: "coalesced"; buildId: string }>
  | Readonly<{
      outcome:
        | "not_found"
        | "company_archived"
        | "invalid_request"
        | "actor_forbidden";
    }>;

export interface ContextBrainBuildPort {
  queueContextBrainBuildForTrigger(
    command: Readonly<{
      companyId: string;
      roleId: string | null;
      trigger: QueueContextBrainBuildTrigger;
      recordId: string;
      outboxEventId: string;
      correlationId: string;
    }>,
  ): Promise<QueueContextBrainBuildForTriggerPortResult>;
  claimContextBrainBuild(
    command: Readonly<{ buildId: string; workflowRunId: string }>,
  ): Promise<ClaimContextBrainBuildPortResult>;
  beginContextBrainComposition(
    command: Readonly<{ buildId: string; workflowRunId: string }>,
  ): Promise<BeginContextBrainCompositionPortResult>;
  settleContextBrainBuild(
    command: SettleContextBrainBuildCommand,
  ): Promise<SettleContextBrainBuildPortResult>;
  deadLetterContextBrainBuild(
    command: Readonly<{ outboxEventId: string; workflowRunId: string }>,
  ): Promise<DeadLetterContextBrainBuildPortResult>;
  queueDueContextBrainBuilds(
    command: Readonly<{ limit: number; correlationId: string }>,
  ): Promise<QueueDueContextBrainBuildsResult>;
  requestContextBrainBuild(
    actor: OutreachActor,
    command: Readonly<{
      companyId: string;
      roleId: string | null;
      correlationId: string;
    }>,
  ): Promise<RequestContextBrainBuildResult>;
}

/** What the model is given. Facts, web text and earlier items sit under keys that say they are untrusted. */
export type ContextBrainComposerInput = Readonly<{
  scope: "company";
  sections: readonly ContextBrainCompanySection[];
  untrustedClientFacts: readonly Readonly<{
    ref: string;
    section: ContextBrainCompanySection;
    statement: string;
    source: Readonly<{
      kind: string;
      group: string;
      datedOn: string | null;
    }>;
  }>[];
  untrustedWebItems: readonly Readonly<{
    ref: string;
    section: ContextBrainCompanySection;
    text: string;
    publishedOn: string | null;
    publishers: readonly string[];
  }>[];
  untrustedPreviousItems: readonly Readonly<{
    ref: string;
    section: ContextBrainCompanySection;
    text: string;
  }>[];
  untrustedKeptItems: readonly Readonly<{
    section: ContextBrainCompanySection;
    text: string;
  }>[];
}>;

export type ContextBrainComposerOutcome =
  | Readonly<{
      outcome: "succeeded";
      output: unknown;
      inputTokenCount: number;
      outputTokenCount: number;
      /** What the provider reported; the command prices it. Null when none. */
      usage: ModelUsage | null;
      providerResponseId: string | null;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: ContextBrainCompositionCallErrorCode;
      retryable: boolean;
    }>;

export interface ContextBrainComposerPort {
  readonly compose: (
    request: Readonly<{
      model: string;
      reasoningEffort: string | null;
      promptTemplate: string;
      outputSchema: unknown;
      schemaVersion: number;
      input: ContextBrainComposerInput;
    }>,
  ) => Promise<ContextBrainComposerOutcome>;
}

const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const invalidRequest = Object.freeze({ outcome: "invalid_request" as const });

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isRunId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 255 &&
    value.trim() === value
  );
}

const triggers = Object.freeze([
  "extraction_finished",
  "item_removed",
  "compose_requested",
] as const);

export type QueueContextBrainBuildForTriggerCommand = Readonly<{
  companyId: unknown;
  roleId: unknown;
  trigger: unknown;
  recordId: unknown;
  outboxEventId: unknown;
  correlationId: unknown;
}>;

/** The first step: queue a build for the event, or join the one already queued. */
export function queueContextBrainBuildForTrigger(
  port: Pick<ContextBrainBuildPort, "queueContextBrainBuildForTrigger">,
  command: QueueContextBrainBuildForTriggerCommand,
): Promise<QueueContextBrainBuildForTriggerPortResult> {
  if (
    !isUuid(command.companyId) ||
    (command.roleId !== null && !isUuid(command.roleId)) ||
    !triggers.includes(command.trigger as QueueContextBrainBuildTrigger) ||
    !isUuid(command.recordId) ||
    !isUuid(command.outboxEventId) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.queueContextBrainBuildForTrigger({
    companyId: command.companyId,
    roleId: command.roleId,
    trigger: command.trigger as QueueContextBrainBuildTrigger,
    recordId: command.recordId,
    outboxEventId: command.outboxEventId,
    correlationId: command.correlationId,
  });
}

export type ClaimContextBrainBuildCommand = Readonly<{
  buildId: unknown;
  workflowRunId: unknown;
}>;

/** One attempt to claim a queued build for this run. */
export function claimContextBrainBuild(
  port: Pick<ContextBrainBuildPort, "claimContextBrainBuild">,
  command: ClaimContextBrainBuildCommand,
): Promise<ClaimContextBrainBuildPortResult> {
  if (!isUuid(command.buildId) || !isRunId(command.workflowRunId))
    return Promise.resolve(invalidRequest);
  return port.claimContextBrainBuild({
    buildId: command.buildId,
    workflowRunId: command.workflowRunId,
  });
}

export type DeadLetterContextBrainBuildCommand = Readonly<{
  outboxEventId: unknown;
  workflowRunId: unknown;
}>;

/** What the failure handler does once the automatic retries are used. */
export function deadLetterContextBrainBuild(
  port: Pick<ContextBrainBuildPort, "deadLetterContextBrainBuild">,
  command: DeadLetterContextBrainBuildCommand,
): Promise<DeadLetterContextBrainBuildPortResult> {
  if (!isUuid(command.outboxEventId) || !isRunId(command.workflowRunId))
    return Promise.resolve(invalidRequest);
  return port.deadLetterContextBrainBuild({
    outboxEventId: command.outboxEventId,
    workflowRunId: command.workflowRunId,
  });
}

export type QueueDueContextBrainBuildsCommand = Readonly<{
  limit: unknown;
  correlationId: unknown;
}>;

/** One pass of the sweep over the Company Brains that are due, bounded to `limit` builds. */
export function queueDueContextBrainBuilds(
  port: Pick<ContextBrainBuildPort, "queueDueContextBrainBuilds">,
  command: QueueDueContextBrainBuildsCommand,
): Promise<QueueDueContextBrainBuildsResult> {
  if (
    typeof command.limit !== "number" ||
    !Number.isInteger(command.limit) ||
    command.limit < 1 ||
    command.limit > contextBrainBuildSweepBatchMaximum ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.queueDueContextBrainBuilds({
    limit: command.limit,
    correlationId: command.correlationId,
  });
}

export type RequestContextBrainBuildCommand = Readonly<{
  actor: OutreachActor;
  companyId: unknown;
  roleId: unknown;
  correlationId: unknown;
}>;

/** A Member asks for the Company Brain to be built again. */
export function requestContextBrainBuildForMember(
  port: Pick<ContextBrainBuildPort, "requestContextBrainBuild">,
  command: RequestContextBrainBuildCommand,
): Promise<RequestContextBrainBuildResult> {
  if (
    !isUuid(command.actor.actorMemberId) ||
    !isUuid(command.actor.actorAuthUserId) ||
    !isUuid(command.companyId) ||
    (command.roleId !== null && !isUuid(command.roleId)) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.requestContextBrainBuild(command.actor, {
    companyId: command.companyId,
    roleId: command.roleId,
    correlationId: command.correlationId,
  });
}

export type ComposeContextBrainCommand = Readonly<{
  buildId: unknown;
  workflowRunId: unknown;
  correlationId: unknown;
}>;

/** How a build ended for the function that drives it. It carries counts and codes, never text. */
export type ComposeContextBrainResult = Readonly<{
  outcome:
    | "published"
    | "unchanged"
    | "nothing_to_build"
    | "superseded"
    | "failed"
    | "retryable_failure"
    | "stale"
    | "not_found";
  versionNumber: number | null;
  path: ContextBrainCompositionPath | null;
  callCount: number;
  factCount: number;
  webItemCount: number;
  keptItemCount: number;
  droppedItemCount: number;
  refusedItemCount: number;
  conflictCount: number;
  errorCode: ContextBrainBuildErrorCode | null;
}>;

function composeResult(
  outcome: ComposeContextBrainResult["outcome"],
  values: Partial<Omit<ComposeContextBrainResult, "outcome">> = {},
): ComposeContextBrainResult {
  return Object.freeze({
    outcome,
    versionNumber: values.versionNumber ?? null,
    path: values.path ?? null,
    callCount: values.callCount ?? 0,
    factCount: values.factCount ?? 0,
    webItemCount: values.webItemCount ?? 0,
    keptItemCount: values.keptItemCount ?? 0,
    droppedItemCount: values.droppedItemCount ?? 0,
    refusedItemCount: values.refusedItemCount ?? 0,
    conflictCount: values.conflictCount ?? 0,
    errorCode: values.errorCode ?? null,
  });
}

const unknownCost: AiRunCost = Object.freeze({ status: "unknown" as const });
const companySectionNames: readonly string[] = contextBrainCompanySections;

function isCompanySection(value: unknown): value is ContextBrainCompanySection {
  return typeof value === "string" && companySectionNames.includes(value);
}

function validProviderResponseId(value: string | null): string | null {
  return typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 255 &&
    value.trim() === value
    ? value
    : null;
}

type CallResult = Readonly<{
  run: SettledContextBrainRun;
  output: ContextBrainCompositionProposal | null;
  retryable: boolean;
}>;

/**
 * Compose a new version of a Company Brain and settle the build. The facts, research items and
 * earlier items live only in this call. Each fact, web item and earlier item gets a short
 * reference, and the model proposes items that cite them; the evidence is built here from the
 * references and the database checks it again. One call carries everything when it fits, else one
 * call per section runs in parallel. An answer that is not the contract, a provider failure or a
 * thrown error is settled as a failed call, and the build is told whether every failure can be
 * retried. Every call is priced and settled whether or not the composition holds. Items the
 * composition cannot ground are dropped and counted; when none is left the build fails and the
 * live version stays.
 */
export async function composeContextBrain(
  port: Pick<
    ContextBrainBuildPort,
    "beginContextBrainComposition" | "settleContextBrainBuild"
  >,
  composer: ContextBrainComposerPort,
  command: ComposeContextBrainCommand,
  clock: AiRunClock = systemAiRunClock,
): Promise<ComposeContextBrainResult> {
  if (
    !isUuid(command.buildId) ||
    !isRunId(command.workflowRunId) ||
    !isUuid(command.correlationId)
  )
    return composeResult("not_found");
  const { buildId, workflowRunId, correlationId } = command;

  const begun = await port.beginContextBrainComposition({
    buildId,
    workflowRunId,
  });
  if (begun.outcome === "unchanged")
    return composeResult("unchanged", { versionNumber: begun.versionNumber });
  if (begun.outcome === "nothing_to_build")
    return composeResult("nothing_to_build");
  if (begun.outcome === "failed")
    return composeResult("failed", { errorCode: begun.errorCode });
  if (begun.outcome === "not_found") return composeResult("not_found");
  if (begun.outcome !== "begun") return composeResult("stale");

  const factRefs = new Map<string, ContextBrainBuildFact>();
  begun.facts.forEach((fact, index) => factRefs.set(`f${index + 1}`, fact));
  const webRefs = new Map<string, ContextBrainBuildWebItem>();
  begun.webItems.forEach((item, index) => webRefs.set(`w${index + 1}`, item));
  const previousDocument = begun.previousVersion;
  const carried = previousDocument
    ? carriedContextBrainItems(previousDocument)
    : [];
  const carriedKeys = new Set(carried.map((item) => item.stableKey));
  const previousItems: ContextBrainCompositionPreviousItem[] = [];
  for (const item of previousDocument?.items ?? []) {
    if (item.origin === "member" || item.pinned) continue;
    if (!isCompanySection(item.sectionKey)) continue;
    previousItems.push(
      Object.freeze({
        ref: `p${previousItems.length + 1}`,
        sectionKey: item.sectionKey,
        text: item.text,
        stableKey: item.stableKey,
      }),
    );
  }
  const keptEntries = carried.flatMap((item) =>
    isCompanySection(item.sectionKey)
      ? [Object.freeze({ section: item.sectionKey, text: item.text })]
      : [],
  );

  const inputFor = (
    section: ContextBrainCompanySection | null,
  ): ContextBrainComposerInput => {
    const wanted = (name: ContextBrainCompanySection) =>
      section === null || name === section;
    return Object.freeze({
      scope: "company" as const,
      sections: Object.freeze(
        section === null ? [...contextBrainCompanySections] : [section],
      ),
      untrustedClientFacts: Object.freeze(
        [...factRefs]
          .filter(([, fact]) => wanted(fact.sectionKey))
          .map(([ref, fact]) =>
            Object.freeze({
              ref,
              section: fact.sectionKey,
              statement: fact.statement,
              source: Object.freeze({
                kind: fact.itemKind,
                group: fact.sourceGroup,
                datedOn: fact.datedOn,
              }),
            }),
          ),
      ),
      untrustedWebItems: Object.freeze(
        [...webRefs]
          .filter(([, item]) => wanted(item.sectionKey))
          .map(([ref, item]) =>
            Object.freeze({
              ref,
              section: item.sectionKey,
              text: item.text,
              publishedOn: item.publishedOn,
              publishers: Object.freeze(
                [
                  ...new Set(
                    item.sources.flatMap((source) =>
                      source.publisher === null ? [] : [source.publisher],
                    ),
                  ),
                ].sort(),
              ),
            }),
          ),
      ),
      untrustedPreviousItems: Object.freeze(
        previousItems
          .filter((item) => wanted(item.sectionKey))
          .map((item) =>
            Object.freeze({
              ref: item.ref,
              section: item.sectionKey,
              text: item.text,
            }),
          ),
      ),
      untrustedKeptItems: Object.freeze(
        keptEntries.filter((item) => wanted(item.section)),
      ),
    });
  };

  const calls = await Promise.allSettled(
    begun.runs.map(async (run): Promise<CallResult> => {
      const failed = (
        errorCode: ContextBrainCompositionCallErrorCode,
        retryable: boolean,
        measured?: Partial<SettledContextBrainRun>,
      ): CallResult =>
        Object.freeze({
          run: Object.freeze({
            aiRunId: run.aiRunId,
            outcome: "failed" as const,
            errorCode,
            inputTokenCount: 0,
            outputTokenCount: 0,
            usageMeasurementStatus: "unknown" as const,
            providerResponseId: null,
            cost: unknownCost,
            ...measured,
          }),
          output: null,
          retryable,
        });
      let outcome: ContextBrainComposerOutcome;
      try {
        outcome = await composer.compose({
          model: begun.prompt.model,
          reasoningEffort: begun.prompt.reasoningEffort,
          promptTemplate: begun.prompt.template,
          outputSchema: begun.prompt.outputSchema,
          schemaVersion: contextBrainCompositionSchemaVersion,
          input: inputFor(run.sectionKey),
        });
      } catch {
        return failed("provider_unknown_failure", true);
      }
      if (outcome.outcome === "failed")
        return failed(outcome.errorCode, outcome.retryable);

      const usageReported = outcome.usage !== null;
      const measured = {
        inputTokenCount: usageReported ? outcome.inputTokenCount : 0,
        outputTokenCount: usageReported ? outcome.outputTokenCount : 0,
        usageMeasurementStatus: usageReported
          ? ("reported" as const)
          : ("unknown" as const),
        providerResponseId: validProviderResponseId(outcome.providerResponseId),
        cost: priceOpenAiRun(begun.prompt.model, outcome.usage, clock),
      };
      const parsed = contextBrainCompositionOutputSchema.safeParse(
        outcome.output,
      );
      if (!parsed.success)
        return failed(
          "context_brain_composition_output_invalid",
          false,
          measured,
        );
      return Object.freeze({
        run: Object.freeze({
          aiRunId: run.aiRunId,
          outcome: "succeeded" as const,
          errorCode: null,
          ...measured,
        }),
        output: parsed.data,
        retryable: false,
      });
    }),
  );
  const results = calls.map((call, index) =>
    call.status === "fulfilled"
      ? call.value
      : Object.freeze({
          run: Object.freeze({
            aiRunId: begun.runs[index]!.aiRunId,
            outcome: "failed" as const,
            errorCode: "provider_unknown_failure" as const,
            inputTokenCount: 0,
            outputTokenCount: 0,
            usageMeasurementStatus: "unknown" as const,
            providerResponseId: null,
            cost: unknownCost,
          }),
          output: null,
          retryable: true,
        } satisfies CallResult),
  );
  const runs = results.map((result) => result.run);
  const base = {
    path: begun.path,
    callCount: begun.runs.length,
    factCount: begun.facts.length,
    webItemCount: begun.webItems.length,
  } as const;

  const failures = results.filter((result) => result.output === null);
  if (failures.length > 0) {
    const lead = failures.find((failure) => !failure.retryable) ?? failures[0]!;
    const retryable = failures.every((failure) => failure.retryable);
    const settled = await port.settleContextBrainBuild({
      buildId,
      workflowRunId,
      correlationId,
      runs,
      result: {
        outcome: "failed",
        errorCode: lead.run.errorCode as ContextBrainCompositionCallErrorCode,
        retryable,
      },
    });
    if (settled.outcome === "retry")
      return composeResult("retryable_failure", {
        ...base,
        errorCode: lead.run.errorCode,
      });
    return settledResult(settled, base);
  }

  // What each call answers is held to what it was sent: its section, and the references of its input.
  const callOutputs: ContextBrainCompositionCallOutput[] = results.map(
    (result, index) => {
      const section = begun.runs[index]!.sectionKey;
      const wanted = (name: ContextBrainCompanySection) =>
        section === null || name === section;
      return Object.freeze({
        output: result.output!,
        sections: Object.freeze(
          section === null ? [...contextBrainCompanySections] : [section],
        ),
        refs: Object.freeze([
          ...[...factRefs]
            .filter(([, fact]) => wanted(fact.sectionKey))
            .map(([ref]) => ref),
          ...[...webRefs]
            .filter(([, item]) => wanted(item.sectionKey))
            .map(([ref]) => ref),
          ...previousItems
            .filter((item) => wanted(item.sectionKey))
            .map((item) => item.ref),
        ]),
      });
    },
  );
  const facts: ContextBrainCompositionFact[] = [...factRefs].map(
    ([ref, fact]) =>
      Object.freeze({
        ref,
        sectionKey: fact.sectionKey,
        datedOn: fact.datedOn,
        quotes: Object.freeze(
          fact.quotes.map((quote) =>
            Object.freeze({
              contextItemId: fact.itemId,
              segmentPosition: quote.segmentPosition,
              quote: quote.quote,
            }),
          ),
        ),
      }),
  );
  const webItems: ContextBrainCompositionWebItem[] = [...webRefs].map(
    ([ref, item]) =>
      Object.freeze({
        ref,
        sectionKey: item.sectionKey,
        publishedOn: item.publishedOn,
        sources: item.sources,
      }),
  );
  const draft = buildContextBrainCompositionDraft({
    calls: callOutputs,
    facts,
    webItems,
    previousItems,
    carried,
  });
  const segments = new Map<string, string | null>(
    begun.segments.map((segment) => [
      contextBrainSegmentKey(segment.contextItemId, segment.segmentPosition),
      segment.text,
    ]),
  );
  const prepared = await prepareComposedContextBrainVersion({
    scope: "company",
    items: draft.items,
    seniorityBand: null,
    segments,
    currentVersion: previousDocument,
  });
  const dropped = prepared.dropped;
  const keptItems =
    prepared.outcome === "prepared"
      ? prepared.items.filter((item) => !carriedKeys.has(item.stableKey))
      : [];
  const counts: ContextBrainCompositionCounts = Object.freeze({
    proposed: draft.counts.proposed,
    kept: keptItems.length,
    dropped:
      draft.counts.unresolved +
      draft.counts.conflictLost +
      dropped.ungrounded +
      dropped.duplicate +
      dropped.invalid,
    refused: dropped.refused,
    conflicts: draft.counts.conflicts,
  });
  const publishable = prepared.outcome === "prepared" && keptItems.length > 0;
  let settled = await port.settleContextBrainBuild({
    buildId,
    workflowRunId,
    correlationId,
    runs,
    result: {
      outcome: "composed",
      counts,
      sections: publishable ? prepared.sections : null,
      items: publishable ? prepared.items : null,
    },
  });
  if (settled.outcome === "invalid_request") {
    // The door refused the shape of what was composed and wrote nothing, so the build would stay
    // composing until its lease lapsed. Settle the same calls as a failure that is not retried, which
    // is the closest reason: the composition is not something the store can take.
    settled = await port.settleContextBrainBuild({
      buildId,
      workflowRunId,
      correlationId,
      runs,
      result: {
        outcome: "failed",
        errorCode: "context_brain_composition_output_invalid",
        retryable: false,
      },
    });
  }
  return settledResult(settled, {
    ...base,
    keptItemCount: counts.kept,
    droppedItemCount: counts.dropped,
    refusedItemCount: counts.refused,
    conflictCount: counts.conflicts,
  });
}

function settledResult(
  settled: SettleContextBrainBuildPortResult,
  values: Partial<Omit<ComposeContextBrainResult, "outcome">>,
): ComposeContextBrainResult {
  switch (settled.outcome) {
    case "published":
    case "unchanged":
      return composeResult(settled.outcome, {
        ...values,
        versionNumber: settled.versionNumber,
      });
    case "failed":
      return composeResult("failed", {
        ...values,
        errorCode: settled.errorCode,
      });
    case "superseded":
      return composeResult("superseded", values);
    case "retry":
      return composeResult("retryable_failure", values);
    case "not_found":
      return composeResult("not_found", values);
    default:
      return composeResult("stale", values);
  }
}
