import type {
  AskClientAssistantPortResult,
  ClientContextFollowUpPort,
  ContextMemberQuestionRecord,
  LoadContextFollowUpPlanPortResult,
  LoadContextFollowUpStatusPortResult,
  OutreachActor,
  RequestContextFollowUpPortResult,
} from "@provena/application";
import {
  contextAskCodesFor,
  contextBrainSectionsFor,
  type ContextAskScope,
  type ContextBrainBuildStatus,
  type ContextFollowUpAskHistory,
  type ContextFollowUpState,
} from "@provena/domain";

export type FakeFollowUpBuild = Readonly<{
  buildId: string;
  companyId: string;
  roleId: string | null;
  status: ContextBrainBuildStatus;
  /** Builds of one scope are ordered by this time, then by id. */
  settledAt: string;
}>;

/** A follow-up the fake wrote, as the database would hold it. */
export type FakeFollowUpRequest = Readonly<{
  requestId: string;
  companyId: string;
  roleId: string | null;
  queuedBy: "brain_build" | "member";
  buildId: string | null;
  askCodes: readonly string[];
  memberId: string | null;
  questionText: string | null;
  queuedAt: string;
}>;

export type FakeFollowUpScopeInput = Readonly<{
  companyId: string;
  roleId: string | null;
  /** Sections the current version does not cover. Defaults to every section. */
  notCovered?: readonly string[];
  /** Null leaves the Brain without a version. */
  versionNumber?: number | null;
  hasSeniorityBand?: boolean;
  hasActiveConnection?: boolean;
  connections?: ContextFollowUpState["connections"];
  asks?: readonly ContextFollowUpAskHistory[];
}>;

const identifier = (prefix: string, n: number) =>
  `${prefix}0000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

function scopeKey(companyId: string, roleId: string | null): string {
  return `${companyId}:${roleId ?? "company"}`;
}

/**
 * The follow-up doors for tests of the plan step and the Member commands, kept in memory with the
 * rules the database applies: only a build that ended published or unchanged and has no later one
 * plans, a build has at most one follow-up, a scope has one open gap follow-up and one open Member
 * question, a Company with no active connection queues nothing, and asks already waiting are
 * dropped. The text of a question stays in `requests`; nothing else here holds it. It is a
 * stand-in, not a second implementation: the database tests prove the doors themselves.
 */
export class FakeClientContextFollowUpStore implements ClientContextFollowUpPort {
  readonly requests: FakeFollowUpRequest[] = [];
  /** Every call, by door name and the scope or build it named, never any text. */
  readonly calls: { door: string; target: string }[] = [];
  /** Set to make a door throw once, to prove a failure is contained. */
  failure: "plan" | "request" | null = null;
  clock = new Date("2026-12-01T12:00:00.000Z");

  private readonly builds = new Map<string, FakeFollowUpBuild>();
  private readonly closed = new Set<string>();
  private readonly scopes = new Map<string, FakeFollowUpScopeInput>();
  private sequence = 0;

  /**
   * `externalBuild` finds a build another fake holds, as the build store of a function test does, so
   * the plan reads the build the run just settled. Builds added with `addBuild` are found first.
   */
  constructor(
    private readonly externalBuild: (
      buildId: string,
    ) => FakeFollowUpBuild | null = () => null,
  ) {}

  private next(prefix: string): string {
    this.sequence += 1;
    return identifier(prefix, this.sequence);
  }

  private maybeFail(
    door: NonNullable<FakeClientContextFollowUpStore["failure"]>,
  ) {
    if (this.failure === door) {
      this.failure = null;
      throw new Error("synthetic database failure");
    }
  }

  /** Describe what the scope's Brain holds. Calling it again replaces the description. */
  setScope(input: FakeFollowUpScopeInput): this {
    this.scopes.set(scopeKey(input.companyId, input.roleId), input);
    return this;
  }

  addBuild(
    input: Omit<FakeFollowUpBuild, "buildId" | "settledAt"> &
      Partial<Pick<FakeFollowUpBuild, "buildId" | "settledAt">>,
  ): FakeFollowUpBuild {
    const build: FakeFollowUpBuild = {
      buildId: input.buildId ?? this.next("a"),
      companyId: input.companyId,
      roleId: input.roleId,
      status: input.status,
      settledAt: input.settledAt ?? this.clock.toISOString(),
    };
    this.builds.set(build.buildId, build);
    return build;
  }

  /** Close a request as expiry or an answer would. */
  closeRequest(requestId: string): this {
    if (!this.requests.some((entry) => entry.requestId === requestId)) {
      throw new Error("unknown request");
    }
    this.closed.add(requestId);
    return this;
  }

  private openRequest(
    companyId: string,
    roleId: string | null,
    queuedBy: FakeFollowUpRequest["queuedBy"],
  ): FakeFollowUpRequest | null {
    return (
      this.requests.find(
        (entry) =>
          entry.companyId === companyId &&
          entry.roleId === roleId &&
          entry.queuedBy === queuedBy &&
          !this.closed.has(entry.requestId),
      ) ?? null
    );
  }

  private stateOf(
    companyId: string,
    roleId: string | null,
  ): ContextFollowUpState {
    const input = this.scopes.get(scopeKey(companyId, roleId)) ?? {
      companyId,
      roleId,
    };
    const scope: ContextAskScope = roleId === null ? "company" : "role";
    const notCovered = input.notCovered ?? contextBrainSectionsFor(scope);
    const versionNumber =
      input.versionNumber === undefined ? 1 : input.versionNumber;
    return {
      scope,
      versionNumber,
      sections:
        versionNumber === null
          ? []
          : contextBrainSectionsFor(scope).map((sectionKey) => ({
              sectionKey,
              coverage: notCovered.includes(sectionKey)
                ? ("not_covered" as const)
                : ("covered" as const),
            })),
      hasSeniorityBand:
        scope === "role" ? (input.hasSeniorityBand ?? true) : null,
      hasActiveConnection: input.hasActiveConnection ?? true,
      connections: input.connections ?? [],
      asks: input.asks ?? [],
      openGapFollowUpId:
        this.openRequest(companyId, roleId, "brain_build")?.requestId ?? null,
      openMemberQuestionId:
        this.openRequest(companyId, roleId, "member")?.requestId ?? null,
      readAt: this.clock,
    };
  }

  private eligibility(
    buildId: string,
  ): FakeFollowUpBuild | "not_found" | "not_eligible" | "superseded" {
    const build = this.builds.get(buildId) ?? this.externalBuild(buildId);
    if (build === undefined || build === null) return "not_found";
    if (build.status !== "published" && build.status !== "unchanged") {
      return "not_eligible";
    }
    for (const other of this.builds.values()) {
      if (
        other.buildId !== build.buildId &&
        other.companyId === build.companyId &&
        other.roleId === build.roleId &&
        (other.status === "published" || other.status === "unchanged") &&
        (other.settledAt > build.settledAt ||
          (other.settledAt === build.settledAt &&
            other.buildId > build.buildId))
      ) {
        return "superseded";
      }
    }
    return build;
  }

  async loadContextFollowUpPlan(
    buildId: string,
  ): Promise<LoadContextFollowUpPlanPortResult> {
    this.calls.push({ door: "loadContextFollowUpPlan", target: buildId });
    this.maybeFail("plan");
    const build = this.eligibility(buildId);
    if (typeof build === "string") return { outcome: build };
    return {
      outcome: "loaded",
      buildId: build.buildId,
      companyId: build.companyId,
      roleId: build.roleId,
      followUpRequestId:
        this.requests.find((entry) => entry.buildId === build.buildId)
          ?.requestId ?? null,
      state: this.stateOf(build.companyId, build.roleId),
    };
  }

  async requestContextFollowUp(
    command: Readonly<{
      buildId: string;
      askCodes: readonly string[];
      correlationId: string;
    }>,
  ): Promise<RequestContextFollowUpPortResult> {
    this.calls.push({
      door: "requestContextFollowUp",
      target: command.buildId,
    });
    this.maybeFail("request");
    const build = this.eligibility(command.buildId);
    if (typeof build === "string") return { outcome: build };
    const scope: ContextAskScope = build.roleId === null ? "company" : "role";
    const catalogue = contextAskCodesFor(scope);
    if (
      command.askCodes.length < 1 ||
      command.askCodes.length > 9 ||
      new Set(command.askCodes).size !== command.askCodes.length ||
      !command.askCodes.every((code) => catalogue.includes(code))
    ) {
      return { outcome: "invalid_request" };
    }
    const state = this.stateOf(build.companyId, build.roleId);
    if (!state.hasActiveConnection) return { outcome: "no_active_connection" };
    const same = this.requests.find((entry) => entry.buildId === build.buildId);
    if (same !== undefined) {
      return { outcome: "already_queued", requestId: same.requestId };
    }
    if (state.openGapFollowUpId !== null) {
      return { outcome: "already_open", requestId: state.openGapFollowUpId };
    }
    const waiting = new Set(
      state.asks
        .filter((entry) => entry.waitingSince !== null)
        .map((entry) => entry.askCode),
    );
    const askCodes = catalogue.filter(
      (code) => command.askCodes.includes(code) && !waiting.has(code),
    );
    if (askCodes.length === 0) return { outcome: "nothing_to_ask" };
    const request: FakeFollowUpRequest = {
      requestId: this.next("d"),
      companyId: build.companyId,
      roleId: build.roleId,
      queuedBy: "brain_build",
      buildId: build.buildId,
      askCodes,
      memberId: null,
      questionText: null,
      queuedAt: this.clock.toISOString(),
    };
    this.requests.push(request);
    return {
      outcome: "queued",
      requestId: request.requestId,
      askCodes,
      outboxEventId: this.next("f"),
    };
  }

  async askClientAssistant(
    actor: OutreachActor,
    command: Readonly<{
      companyId: string;
      roleId: string | null;
      questionText: string;
      correlationId: string;
    }>,
  ): Promise<AskClientAssistantPortResult> {
    this.calls.push({
      door: "askClientAssistant",
      target: scopeKey(command.companyId, command.roleId),
    });
    const state = this.stateOf(command.companyId, command.roleId);
    if (!state.hasActiveConnection) return { outcome: "no_active_connection" };
    if (state.openMemberQuestionId !== null) {
      return { outcome: "already_open", requestId: state.openMemberQuestionId };
    }
    const request: FakeFollowUpRequest = {
      requestId: this.next("d"),
      companyId: command.companyId,
      roleId: command.roleId,
      queuedBy: "member",
      buildId: null,
      askCodes: ["member_question"],
      memberId: actor.actorMemberId,
      questionText: command.questionText,
      queuedAt: this.clock.toISOString(),
    };
    this.requests.push(request);
    return {
      outcome: "queued",
      requestId: request.requestId,
      outboxEventId: this.next("f"),
    };
  }

  async loadContextFollowUpStatus(
    _actor: OutreachActor,
    command: Readonly<{ companyId: string; roleId: string | null }>,
  ): Promise<LoadContextFollowUpStatusPortResult> {
    this.calls.push({
      door: "loadContextFollowUpStatus",
      target: scopeKey(command.companyId, command.roleId),
    });
    const memberQuestions: ContextMemberQuestionRecord[] = this.requests
      .filter(
        (entry) =>
          entry.queuedBy === "member" &&
          entry.companyId === command.companyId &&
          entry.roleId === command.roleId,
      )
      .map((entry) => ({
        requestId: entry.requestId,
        askId: `${entry.requestId}:ask`,
        status: this.closed.has(entry.requestId)
          ? ("expired" as const)
          : ("queued" as const),
        queuedAt: entry.queuedAt,
        askedByMemberId: entry.memberId ?? "",
        questionText: entry.questionText,
        answeredItemCount: 0,
        lastOutcome: null,
        lastReportedAt: null,
      }))
      .reverse();
    return {
      outcome: "loaded",
      state: this.stateOf(command.companyId, command.roleId),
      memberQuestions,
    };
  }
}
