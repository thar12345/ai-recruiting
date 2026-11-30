import {
  contextBrainItemTextRefusal,
  contextItemExtractionOutputSchema,
  contextItemExtractionSchemaVersion,
} from "@provena/contracts";
import {
  contextBrainCompanySections,
  contextBrainRoleSections,
  contextExtractionRequeueBatchMaximum,
  groundContextExtractionWindow,
  normalizeContextBrainItemText,
  normalizeContextQuoteText,
  type AiRunCost,
  type ContextExtractionDraftFact,
  type ContextExtractionErrorCode,
  type GroundedContextFact,
  type ModelUsage,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "./ai-run-cost.ts";
import type { OutreachActor } from "./outreach-sending.ts";

/**
 * The first read of a context item. A model reads one window of numbered segments at a time and
 * returns facts with word-for-word quotes; code keeps a fact only when the rules of
 * `groundContextExtractionWindow` hold and the database accepts it again. Everything these
 * commands return is an outcome name, an id or a count: item text, facts and quotes stay inside the
 * step that reads the window.
 */

/** Why one model call failed: a provider code, no key, or an answer that is not the contract. */
export type ContextExtractionCallErrorCode = Extract<
  ContextExtractionErrorCode,
  | "configuration_unavailable"
  | "context_extraction_output_invalid"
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

export type StartContextItemExtractionPortResult =
  | Readonly<{
      outcome: "claimed";
      extractionId: string;
      attemptNumber: number;
      windowCount: number;
    }>
  | Readonly<{
      /** Another run holds the attempt until this time. */
      outcome: "busy";
      retryAt: string;
    }>
  | Readonly<{
      outcome: "already_extracted" | "already_ended";
      extractionId: string;
    }>
  | Readonly<{
      outcome:
        | "not_extractable"
        | "prompt_unavailable"
        | "item_too_large"
        | "not_found"
        | "invalid_request";
    }>;

export type ContextExtractionWindowItem = Readonly<{
  kind: string;
  title: string;
  scope: "company" | "role";
}>;

export type ContextExtractionWindowRole = Readonly<{
  id: string;
  title: string;
}>;

export type ContextExtractionWindowSegment = Readonly<{
  position: number;
  text: string;
}>;

export type BeginContextExtractionWindowPortResult =
  | Readonly<{
      outcome: "begun";
      aiRunId: string;
      model: string;
      reasoningEffort: string | null;
      promptTemplate: string;
      outputSchema: unknown;
      item: ContextExtractionWindowItem;
      roles: readonly ContextExtractionWindowRole[];
      segments: readonly ContextExtractionWindowSegment[];
    }>
  | Readonly<{
      outcome: "already_recorded";
      factsReturned: number;
      factsKept: number;
    }>
  | Readonly<{
      outcome:
        | "stale"
        | "item_unavailable"
        | "failed"
        | "spend_ceiling_reached"
        | "not_found"
        | "invalid_request";
    }>;

/** What grounding returns for a window, in counts that add up to the facts the model returned. */
export type ContextExtractionWindowCounts = Readonly<{
  returned: number;
  unquoted: number;
  scope: number;
  refused: number;
  privateIndividual: number;
  duplicate: number;
}>;

export type RecordContextExtractionWindowCommand = Readonly<{
  extractionId: string;
  workflowRunId: string;
  windowNumber: number;
  aiRunId: string;
  inputTokenCount: number;
  outputTokenCount: number;
  usageMeasurementStatus: "reported" | "unknown";
  providerResponseId: string | null;
  cost: AiRunCost;
  result:
    | Readonly<{
        outcome: "succeeded";
        facts: readonly GroundedContextFact[];
        counts: ContextExtractionWindowCounts;
      }>
    | Readonly<{
        outcome: "failed";
        errorCode: ContextExtractionCallErrorCode;
        retryable: boolean;
      }>;
}>;

export type RecordContextExtractionWindowPortResult =
  | Readonly<{
      outcome: "recorded" | "already_recorded";
      factsReturned: number;
      factsKept: number;
    }>
  | Readonly<{
      outcome:
        | "retry"
        | "failed"
        | "stale"
        | "item_unavailable"
        | "not_found"
        | "invalid_request";
    }>;

export type CompleteContextItemExtractionPortResult =
  | Readonly<{
      outcome: "extracted" | "replayed";
      factsReturned: number;
      factsKept: number;
      buildRequestCount: number;
    }>
  | Readonly<{
      outcome:
        | "windows_pending"
        | "stale"
        | "item_unavailable"
        | "not_found"
        | "invalid_request";
    }>;

export type DeadLetterContextItemExtractionPortResult =
  | Readonly<{
      outcome: "dead_lettered" | "replayed";
      extractionId: string;
    }>
  | Readonly<{
      outcome: "not_eligible" | "not_found" | "invalid_request";
    }>;

export type RequeueContextItemExtractionsResult =
  | Readonly<{
      outcome: "requeued";
      queuedCount: number;
      redispatchedCount: number;
      hasMore: boolean;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export type RetryContextItemExtractionResult =
  | Readonly<{
      outcome: "queued";
      itemId: string;
      extractionId: string;
      attemptNumber: number;
      outboxEventId: string;
    }>
  | Readonly<{
      outcome: "already_queued" | "already_extracted";
      itemId: string;
    }>
  | Readonly<{
      outcome:
        "not_found" | "not_extractable" | "invalid_request" | "actor_forbidden";
    }>;

export interface ContextItemExtractionPort {
  startContextItemExtraction(
    command: Readonly<{
      itemId: string;
      outboxEventId: string;
      workflowRunId: string;
      correlationId: string;
    }>,
  ): Promise<StartContextItemExtractionPortResult>;
  beginContextExtractionWindow(
    command: Readonly<{
      extractionId: string;
      workflowRunId: string;
      windowNumber: number;
    }>,
  ): Promise<BeginContextExtractionWindowPortResult>;
  recordContextExtractionWindow(
    command: RecordContextExtractionWindowCommand,
  ): Promise<RecordContextExtractionWindowPortResult>;
  completeContextItemExtraction(
    command: Readonly<{
      extractionId: string;
      workflowRunId: string;
      correlationId: string;
    }>,
  ): Promise<CompleteContextItemExtractionPortResult>;
  deadLetterContextItemExtraction(
    command: Readonly<{ itemId: string; workflowRunId: string }>,
  ): Promise<DeadLetterContextItemExtractionPortResult>;
  requeueContextItemExtractions(
    command: Readonly<{ limit: number; correlationId: string }>,
  ): Promise<RequeueContextItemExtractionsResult>;
  retryContextItemExtraction(
    actor: OutreachActor,
    command: Readonly<{ itemId: string; correlationId: string }>,
  ): Promise<RetryContextItemExtractionResult>;
}

/** What the model is given. Item text and titles sit under keys that say they are untrusted. */
export type ContextItemExtractorInput = Readonly<{
  itemScope: "company" | "role";
  sections: Readonly<{
    company: readonly string[];
    role: readonly string[];
  }>;
  roles: readonly Readonly<{ ref: string; untrustedTitle: string }>[];
  untrustedItem: Readonly<{
    kind: string;
    title: string;
    segments: readonly Readonly<{ segment: number; text: string }>[];
  }>;
}>;

export type ContextItemExtractorOutcome =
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
      errorCode: ContextExtractionCallErrorCode;
      retryable: boolean;
    }>;

export interface ContextItemExtractorPort {
  readonly extract: (
    request: Readonly<{
      model: string;
      reasoningEffort: string | null;
      promptTemplate: string;
      outputSchema: unknown;
      schemaVersion: number;
      input: ContextItemExtractorInput;
    }>,
  ) => Promise<ContextItemExtractorOutcome>;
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

export type StartContextItemExtractionCommand = Readonly<{
  itemId: unknown;
  outboxEventId: unknown;
  workflowRunId: unknown;
  correlationId: unknown;
}>;

/** The first step: claim the extraction of the item the event names. */
export function startContextItemExtraction(
  port: Pick<ContextItemExtractionPort, "startContextItemExtraction">,
  command: StartContextItemExtractionCommand,
): Promise<StartContextItemExtractionPortResult> {
  if (
    !isUuid(command.itemId) ||
    !isUuid(command.outboxEventId) ||
    !isRunId(command.workflowRunId) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.startContextItemExtraction({
    itemId: command.itemId,
    outboxEventId: command.outboxEventId,
    workflowRunId: command.workflowRunId,
    correlationId: command.correlationId,
  });
}

export type CompleteContextItemExtractionCommand = Readonly<{
  extractionId: unknown;
  workflowRunId: unknown;
  correlationId: unknown;
}>;

/** The last step: every window is recorded, so the facts stand and the Brains are asked for. */
export function completeContextItemExtraction(
  port: Pick<ContextItemExtractionPort, "completeContextItemExtraction">,
  command: CompleteContextItemExtractionCommand,
): Promise<CompleteContextItemExtractionPortResult> {
  if (
    !isUuid(command.extractionId) ||
    !isRunId(command.workflowRunId) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.completeContextItemExtraction({
    extractionId: command.extractionId,
    workflowRunId: command.workflowRunId,
    correlationId: command.correlationId,
  });
}

export type DeadLetterContextItemExtractionCommand = Readonly<{
  itemId: unknown;
  workflowRunId: unknown;
}>;

/** What the failure handler does once the automatic retries are used. */
export function deadLetterContextItemExtraction(
  port: Pick<ContextItemExtractionPort, "deadLetterContextItemExtraction">,
  command: DeadLetterContextItemExtractionCommand,
): Promise<DeadLetterContextItemExtractionPortResult> {
  if (!isUuid(command.itemId) || !isRunId(command.workflowRunId))
    return Promise.resolve(invalidRequest);
  return port.deadLetterContextItemExtraction({
    itemId: command.itemId,
    workflowRunId: command.workflowRunId,
  });
}

export type RequeueContextItemExtractionsCommand = Readonly<{
  limit: unknown;
  correlationId: unknown;
}>;

/** One pass of the sweep over extractions that never ran, bounded to `limit` items. */
export function requeueContextItemExtractions(
  port: Pick<ContextItemExtractionPort, "requeueContextItemExtractions">,
  command: RequeueContextItemExtractionsCommand,
): Promise<RequeueContextItemExtractionsResult> {
  if (
    typeof command.limit !== "number" ||
    !Number.isInteger(command.limit) ||
    command.limit < 1 ||
    command.limit > contextExtractionRequeueBatchMaximum ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.requeueContextItemExtractions({
    limit: command.limit,
    correlationId: command.correlationId,
  });
}

export type RetryContextItemExtractionCommand = Readonly<{
  actor: OutreachActor;
  itemId: unknown;
  correlationId: unknown;
}>;

/** A Member asks for the facts of an item to be extracted again. */
export function retryContextItemExtractionForMember(
  port: Pick<ContextItemExtractionPort, "retryContextItemExtraction">,
  command: RetryContextItemExtractionCommand,
): Promise<RetryContextItemExtractionResult> {
  if (
    !isUuid(command.actor.actorMemberId) ||
    !isUuid(command.actor.actorAuthUserId) ||
    !isUuid(command.itemId) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.retryContextItemExtraction(command.actor, {
    itemId: command.itemId,
    correlationId: command.correlationId,
  });
}

export type RunContextExtractionWindowCommand = Readonly<{
  extractionId: unknown;
  workflowRunId: unknown;
  windowNumber: unknown;
}>;

/** How a window ended for the function that loops over them. It carries counts and nothing else. */
export type RunContextExtractionWindowResult = Readonly<{
  outcome:
    | "recorded"
    | "already_recorded"
    | "retryable_failure"
    | "failed"
    | "item_unavailable"
    | "spend_ceiling_reached"
    | "stale"
    | "not_found";
  factsReturned: number;
  factsKept: number;
}>;

function windowResult(
  outcome: RunContextExtractionWindowResult["outcome"],
  factsReturned = 0,
  factsKept = 0,
): RunContextExtractionWindowResult {
  return Object.freeze({ outcome, factsReturned, factsKept });
}

const unknownCost: AiRunCost = Object.freeze({ status: "unknown" as const });

function recordedWindowResult(
  recorded: RecordContextExtractionWindowPortResult,
): RunContextExtractionWindowResult {
  switch (recorded.outcome) {
    case "recorded":
    case "already_recorded":
      return windowResult(
        recorded.outcome,
        recorded.factsReturned,
        recorded.factsKept,
      );
    case "retry":
      return windowResult("retryable_failure");
    case "failed":
    case "stale":
    case "item_unavailable":
    case "not_found":
      return windowResult(recorded.outcome);
    default:
      return windowResult("stale");
  }
}

/**
 * Read one window with the model and record what held up. The window's text lives only in this
 * call. An answer that is not the contract, a provider failure or a thrown error is recorded as a
 * failed call; a failure the provider may recover from asks for another call. Facts about age or
 * gender, and facts or quotes with contact details, are dropped here and counted as refused, because
 * a quote is never edited: that would stop it being word for word.
 */
export async function runContextExtractionWindow(
  port: Pick<
    ContextItemExtractionPort,
    "beginContextExtractionWindow" | "recordContextExtractionWindow"
  >,
  extractor: ContextItemExtractorPort,
  command: RunContextExtractionWindowCommand,
  clock: AiRunClock = systemAiRunClock,
): Promise<RunContextExtractionWindowResult> {
  if (
    !isUuid(command.extractionId) ||
    !isRunId(command.workflowRunId) ||
    typeof command.windowNumber !== "number" ||
    !Number.isInteger(command.windowNumber) ||
    command.windowNumber < 1 ||
    command.windowNumber > 30
  )
    return windowResult("not_found");
  const { extractionId, workflowRunId, windowNumber } = command;

  const begun = await port.beginContextExtractionWindow({
    extractionId,
    workflowRunId,
    windowNumber,
  });
  if (begun.outcome === "already_recorded")
    return windowResult(
      "already_recorded",
      begun.factsReturned,
      begun.factsKept,
    );
  if (begun.outcome !== "begun") {
    return begun.outcome === "failed" ||
      begun.outcome === "item_unavailable" ||
      begun.outcome === "spend_ceiling_reached" ||
      begun.outcome === "not_found"
      ? windowResult(begun.outcome)
      : windowResult("stale");
  }

  const roleRefs = new Map<string, string>();
  const roles = begun.roles.map((role, index) => {
    const ref = `role_${index + 1}`;
    roleRefs.set(ref, role.id);
    return Object.freeze({ ref, untrustedTitle: role.title });
  });
  const segments = new Map<number, string | null>(
    begun.segments.map((segment) => [segment.position, segment.text]),
  );
  const positions = begun.segments.map((segment) => segment.position);
  const input: ContextItemExtractorInput = Object.freeze({
    itemScope: begun.item.scope,
    sections: Object.freeze({
      company: contextBrainCompanySections,
      role: contextBrainRoleSections,
    }),
    roles: Object.freeze(roles),
    untrustedItem: Object.freeze({
      kind: begun.item.kind,
      title: begun.item.title,
      segments: Object.freeze(
        begun.segments.map((segment) =>
          Object.freeze({ segment: segment.position, text: segment.text }),
        ),
      ),
    }),
  });

  let extracted: ContextItemExtractorOutcome;
  try {
    extracted = await extractor.extract({
      model: begun.model,
      reasoningEffort: begun.reasoningEffort,
      promptTemplate: begun.promptTemplate,
      outputSchema: begun.outputSchema,
      schemaVersion: contextItemExtractionSchemaVersion,
      input,
    });
  } catch {
    extracted = Object.freeze({
      outcome: "failed",
      errorCode: "provider_unknown_failure",
      retryable: true,
    });
  }

  const call = {
    extractionId,
    workflowRunId,
    windowNumber,
    aiRunId: begun.aiRunId,
  } as const;

  if (extracted.outcome === "failed") {
    return recordedWindowResult(
      await port.recordContextExtractionWindow({
        ...call,
        inputTokenCount: 0,
        outputTokenCount: 0,
        usageMeasurementStatus: "unknown",
        providerResponseId: null,
        cost: unknownCost,
        result: {
          outcome: "failed",
          errorCode: extracted.errorCode,
          retryable: extracted.retryable,
        },
      }),
    );
  }

  const usageReported = extracted.usage !== null;
  const measured = {
    inputTokenCount: usageReported ? extracted.inputTokenCount : 0,
    outputTokenCount: usageReported ? extracted.outputTokenCount : 0,
    usageMeasurementStatus: usageReported ? "reported" : "unknown",
    providerResponseId:
      typeof extracted.providerResponseId === "string" &&
      extracted.providerResponseId.length >= 1 &&
      extracted.providerResponseId.length <= 255 &&
      extracted.providerResponseId.trim() === extracted.providerResponseId
        ? extracted.providerResponseId
        : null,
    cost: priceOpenAiRun(begun.model, extracted.usage, clock),
  } as const;

  const parsed = contextItemExtractionOutputSchema.safeParse(extracted.output);
  if (!parsed.success) {
    return recordedWindowResult(
      await port.recordContextExtractionWindow({
        ...call,
        ...measured,
        result: {
          outcome: "failed",
          errorCode: "context_extraction_output_invalid",
          retryable: false,
        },
      }),
    );
  }

  let refused = 0;
  const candidates: ContextExtractionDraftFact[] = [];
  for (const fact of parsed.data.facts) {
    // The database tests the normalized values, so a number split by a non-breaking space, a
    // tab or a line break must be refused here, not end the attempt at the record door.
    if (
      contextBrainItemTextRefusal(
        normalizeContextBrainItemText(fact.statement),
      ) !== null
    ) {
      refused += 1;
      continue;
    }
    const quotes = fact.quotes.filter(
      (quote) =>
        contextBrainItemTextRefusal(normalizeContextQuoteText(quote.text)) ===
        null,
    );
    if (quotes.length === 0) {
      refused += 1;
      continue;
    }
    candidates.push({ ...fact, quotes });
  }
  const grounded = groundContextExtractionWindow(candidates, {
    itemScope: begun.item.scope,
    itemRoleId:
      begun.item.scope === "role" ? (begun.roles[0]?.id ?? null) : null,
    roleRefs,
    segments,
    firstPosition: positions.length === 0 ? 1 : Math.min(...positions),
    lastPosition: positions.length === 0 ? 1 : Math.max(...positions),
  });

  return recordedWindowResult(
    await port.recordContextExtractionWindow({
      ...call,
      ...measured,
      result: {
        outcome: "succeeded",
        facts: grounded.facts,
        counts: Object.freeze({
          returned: parsed.data.facts.length,
          unquoted: grounded.counts.unquoted,
          scope: grounded.counts.scope,
          refused,
          privateIndividual: grounded.counts.privateIndividual,
          duplicate: grounded.counts.duplicate,
        }),
      },
    }),
  );
}
