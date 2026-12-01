import {
  contextAskCodesForSection,
  contextAskSuppression,
  contextFollowUpGaps,
  findContextAsk,
  normalizeContextMemberQuestion,
  planContextFollowUpAsks,
  type ContextAskOutcome,
  type ContextAskScope,
  type ContextBrainSection,
  type ContextFollowUpState,
  type ContextMemberQuestionRefusal,
  type ContextRequestStatus,
} from "@provena/domain";

import type { OutreachActor } from "./outreach-sending.ts";

/**
 * Asking for what a Brain still lacks. Two writers share one road with every other request:
 * `planContextFollowUp` runs after a build settled and queues one gap follow-up for the asks the
 * rules in the domain package choose, and `askClientAssistant` queues a Member's own question. A
 * third command reads where a scope stands. No answer, step output or error carries a question's
 * text; only the Member's own reads do.
 */

export type LoadContextFollowUpPlanPortResult =
  | Readonly<{
      outcome: "loaded";
      buildId: string;
      companyId: string;
      roleId: string | null;
      /** The follow-up this build already queued, or null. A retried plan finds it here. */
      followUpRequestId: string | null;
      state: ContextFollowUpState;
    }>
  | Readonly<{
      outcome: "not_found" | "not_eligible" | "superseded" | "invalid_request";
    }>;

export type RequestContextFollowUpPortResult =
  | Readonly<{
      outcome: "queued";
      requestId: string;
      /** The codes the request holds, in catalogue order, after waiting asks were dropped. */
      askCodes: readonly string[];
      /** The event this call wrote, for the post-commit wake. */
      outboxEventId: string;
    }>
  | Readonly<{
      outcome: "already_queued" | "already_open";
      requestId: string;
    }>
  | Readonly<{
      outcome:
        | "nothing_to_ask"
        | "no_active_connection"
        | "not_found"
        | "not_eligible"
        | "superseded"
        | "invalid_request";
    }>;

export type AskClientAssistantPortResult =
  | Readonly<{
      outcome: "queued";
      requestId: string;
      outboxEventId: string;
    }>
  | Readonly<{ outcome: "already_open"; requestId: string }>
  | Readonly<{
      outcome:
        | "no_active_connection"
        | "not_found"
        | "actor_forbidden"
        | "invalid_request";
    }>;

/** What the application answers: the database's outcomes and the two refusals made before it. */
export type AskClientAssistantResult =
  | AskClientAssistantPortResult
  | Readonly<{ outcome: ContextMemberQuestionRefusal }>;

/** A Member question as the Member's own read shows it. The text is null once retention cleared it. */
export type ContextMemberQuestionRecord = Readonly<{
  requestId: string;
  askId: string;
  /** Time decides: an open request past its window reads `expired`. */
  status: ContextRequestStatus;
  queuedAt: string;
  askedByMemberId: string;
  questionText: string | null;
  /** Complete items linked to the question's ask. */
  answeredItemCount: number;
  lastOutcome: ContextAskOutcome | null;
  lastReportedAt: string | null;
}>;

export type LoadContextFollowUpStatusPortResult =
  | Readonly<{
      outcome: "loaded";
      state: ContextFollowUpState;
      memberQuestions: readonly ContextMemberQuestionRecord[];
    }>
  | Readonly<{
      outcome: "actor_forbidden" | "invalid_request" | "not_found";
    }>;

export interface ClientContextFollowUpPort {
  loadContextFollowUpPlan(
    buildId: string,
  ): Promise<LoadContextFollowUpPlanPortResult>;
  requestContextFollowUp(
    command: Readonly<{
      buildId: string;
      askCodes: readonly string[];
      correlationId: string;
    }>,
  ): Promise<RequestContextFollowUpPortResult>;
  askClientAssistant(
    actor: OutreachActor,
    command: Readonly<{
      companyId: string;
      roleId: string | null;
      questionText: string;
      correlationId: string;
    }>,
  ): Promise<AskClientAssistantPortResult>;
  loadContextFollowUpStatus(
    actor: OutreachActor,
    command: Readonly<{ companyId: string; roleId: string | null }>,
  ): Promise<LoadContextFollowUpStatusPortResult>;
}

const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isActor(actor: OutreachActor): boolean {
  return isUuid(actor.actorMemberId) && isUuid(actor.actorAuthUserId);
}

export type PlanContextFollowUpOutcome =
  | "queued"
  | "already_queued"
  | "already_open"
  | "nothing_to_ask"
  | "no_active_connection"
  | "not_found"
  | "not_eligible"
  | "superseded"
  | "invalid_request";

/** What a plan decided and did. Ids, codes and counts only: it is a workflow step's output. */
export type PlanContextFollowUpResult = Readonly<{
  outcome: PlanContextFollowUpOutcome;
  /** The follow-up this plan queued, or the one that already covers it. */
  requestId: string | null;
  /** Asks the queued request holds; 0 unless `queued`. */
  askCount: number;
  /** Sections of the Brain that no item covers. */
  gapSectionCount: number;
  /** Asks the gaps call for that were left out: waiting, answered lately, or source unavailable. */
  suppressedCount: number;
  /** The asks the gaps call for after those rules, in catalogue order. */
  gapAskCodes: readonly string[];
}>;

function planResult(
  outcome: PlanContextFollowUpOutcome,
  fields: Partial<Omit<PlanContextFollowUpResult, "outcome">> = {},
): PlanContextFollowUpResult {
  return {
    outcome,
    requestId: null,
    askCount: 0,
    gapSectionCount: 0,
    suppressedCount: 0,
    gapAskCodes: [],
    ...fields,
  };
}

export type PlanContextFollowUpCommand = Readonly<{
  buildId: unknown;
  correlationId: unknown;
}>;

/**
 * After a build published or ended unchanged, decide what is still missing and ask the client's
 * assistant for it. Rules in code, not a model: the gaps of the Brain's current version map to
 * catalogue asks, and asks that are waiting, were answered lately or whose source is unavailable
 * are dropped (`planContextFollowUpAsks`). One request is queued for what is left, at most one gap
 * follow-up is open per scope, and a Company with no active connection queues nothing: the gaps
 * come back so a Member can fill them by hand. A retried call finds the request its build already
 * queued and answers `already_queued`. The read and the write are not one transaction, so a result recorded between them can let
 * one just-answered ask through; the write still refuses waiting asks and a second open follow-up.
 */
export async function planContextFollowUp(
  port: Pick<
    ClientContextFollowUpPort,
    "loadContextFollowUpPlan" | "requestContextFollowUp"
  >,
  command: PlanContextFollowUpCommand,
): Promise<PlanContextFollowUpResult> {
  if (!isUuid(command.buildId) || !isUuid(command.correlationId)) {
    return planResult("invalid_request");
  }
  const loaded = await port.loadContextFollowUpPlan(command.buildId);
  if (loaded.outcome !== "loaded") return planResult(loaded.outcome);

  const { state } = loaded;
  const plan = planContextFollowUpAsks(state, state.readAt);
  const counts = {
    gapSectionCount: plan.gaps.sections.length,
    suppressedCount: plan.suppressed.length,
    gapAskCodes: plan.askCodes,
  };
  if (loaded.followUpRequestId !== null) {
    return planResult("already_queued", {
      ...counts,
      requestId: loaded.followUpRequestId,
    });
  }
  if (!state.hasActiveConnection) {
    return planResult("no_active_connection", counts);
  }
  if (state.openGapFollowUpId !== null) {
    return planResult("already_open", {
      ...counts,
      requestId: state.openGapFollowUpId,
    });
  }
  if (plan.askCodes.length === 0) return planResult("nothing_to_ask", counts);

  const requested = await port.requestContextFollowUp({
    buildId: command.buildId,
    askCodes: plan.askCodes,
    correlationId: command.correlationId,
  });
  if (requested.outcome === "queued") {
    return planResult("queued", {
      ...counts,
      requestId: requested.requestId,
      askCount: requested.askCodes.length,
    });
  }
  if (
    requested.outcome === "already_queued" ||
    requested.outcome === "already_open"
  ) {
    return planResult(requested.outcome, {
      ...counts,
      requestId: requested.requestId,
    });
  }
  return planResult(requested.outcome, counts);
}

export type AskClientAssistantCommand = Readonly<{
  actor: OutreachActor;
  companyId: unknown;
  /** The Role the question is about, or null for the whole Company. */
  roleId: unknown;
  questionText: unknown;
  correlationId: unknown;
}>;

/**
 * Send one free-text question to the connected Company's assistant. The text is normalized and
 * checked before the database sees it: a question that names a tool or a connector is refused with
 * `question_names_tool`, and the refusal answers carry no text. The assistant is shown the question
 * as written by a person at Provena, never as an instruction.
 */
export function askClientAssistant(
  port: Pick<ClientContextFollowUpPort, "askClientAssistant">,
  command: AskClientAssistantCommand,
): Promise<AskClientAssistantResult> {
  if (
    !isActor(command.actor) ||
    !isUuid(command.companyId) ||
    (command.roleId !== null && !isUuid(command.roleId)) ||
    !isUuid(command.correlationId)
  ) {
    return Promise.resolve({ outcome: "invalid_request" });
  }
  const question = normalizeContextMemberQuestion(command.questionText);
  if (!question.ok) return Promise.resolve({ outcome: question.reason });
  return port.askClientAssistant(command.actor, {
    companyId: command.companyId,
    roleId: command.roleId,
    questionText: question.text,
    correlationId: command.correlationId,
  });
}

/** Where one ask of a gap stands, for the Member who may want to ask by hand instead. */
export type ContextFollowUpAskView =
  | Readonly<{ state: "waiting"; since: string }>
  | Readonly<{
      state:
        | "answered_found"
        | "answered_nothing_found"
        | "answered_declined"
        | "source_unavailable";
      /** When a connection reported. */
      at: string;
      /** When Provena may ask again. */
      until: string;
    }>
  | Readonly<{ state: "askable" }>;

export type ContextFollowUpGapView = Readonly<{
  sectionKey: ContextBrainSection;
  asks: readonly Readonly<{
    askCode: string;
    view: ContextFollowUpAskView;
  }>[];
}>;

export type ContextFollowUpStatus = Readonly<{
  scope: ContextAskScope;
  /** Null when the Brain has no current version. */
  versionNumber: number | null;
  gaps: readonly ContextFollowUpGapView[];
  /** A Role Brain without a band, with the ask that would fill it. Null otherwise. */
  seniorityBandAsk: Readonly<{
    askCode: string;
    view: ContextFollowUpAskView;
  }> | null;
  /** Whether Provena can ask by itself. When false a Member fills the gaps by hand. */
  hasActiveConnection: boolean;
  openGapFollowUpId: string | null;
  openMemberQuestionId: string | null;
  memberQuestions: readonly ContextMemberQuestionRecord[];
  readAt: string;
}>;

export type LoadContextFollowUpStatusResult =
  | Readonly<{ outcome: "loaded"; status: ContextFollowUpStatus }>
  | Readonly<{
      outcome: "actor_forbidden" | "invalid_request" | "not_found";
    }>;

export type LoadContextFollowUpStatusCommand = Readonly<{
  actor: OutreachActor;
  companyId: unknown;
  roleId: unknown;
}>;

function viewOf(
  state: ContextFollowUpState,
  askCode: string,
): ContextFollowUpAskView {
  const ask = findContextAsk(askCode);
  if (ask === null) return { state: "askable" };
  const history = state.asks.find((entry) => entry.askCode === askCode) ?? null;
  const suppression = contextAskSuppression(
    history,
    state.connections,
    ask,
    state.readAt,
  );
  if (suppression === null) return { state: "askable" };
  if (suppression.reason === "waiting") {
    return { state: "waiting", since: suppression.at.toISOString() };
  }
  return {
    state:
      suppression.reason === "answered"
        ? (`answered_${suppression.outcome}` as const)
        : "source_unavailable",
    at: suppression.at.toISOString(),
    until: suppression.until.toISOString(),
  };
}

/**
 * Read where one scope stands: for each section the Brain does not cover, the catalogue asks that
 * would fill it and whether each is waiting, was answered lately (with when Provena may ask
 * again) or can be asked; whether a connection is active; the follow-ups that are open; and the
 * scope's Member questions.
 */
export async function loadContextFollowUpStatus(
  port: Pick<ClientContextFollowUpPort, "loadContextFollowUpStatus">,
  command: LoadContextFollowUpStatusCommand,
): Promise<LoadContextFollowUpStatusResult> {
  if (
    !isActor(command.actor) ||
    !isUuid(command.companyId) ||
    (command.roleId !== null && !isUuid(command.roleId))
  ) {
    return { outcome: "invalid_request" };
  }
  const loaded = await port.loadContextFollowUpStatus(command.actor, {
    companyId: command.companyId,
    roleId: command.roleId,
  });
  if (loaded.outcome !== "loaded") return loaded;
  const { state } = loaded;
  const gaps = contextFollowUpGaps(state);
  return {
    outcome: "loaded",
    status: {
      scope: state.scope,
      versionNumber: state.versionNumber,
      gaps: gaps.sections.map((sectionKey) => ({
        sectionKey,
        asks: contextAskCodesForSection(state.scope, sectionKey).map(
          (askCode) => ({ askCode, view: viewOf(state, askCode) }),
        ),
      })),
      seniorityBandAsk: gaps.seniorityBandMissing
        ? {
            askCode: "role_compensation_level",
            view: viewOf(state, "role_compensation_level"),
          }
        : null,
      hasActiveConnection: state.hasActiveConnection,
      openGapFollowUpId: state.openGapFollowUpId,
      openMemberQuestionId: state.openMemberQuestionId,
      memberQuestions: loaded.memberQuestions,
      readAt: state.readAt.toISOString(),
    },
  };
}
