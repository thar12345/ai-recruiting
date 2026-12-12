import type {
  AgentConversationPort,
  AgentJsonObject,
  AgentJsonValue,
  AgentToolCallStatus,
  AgentTurnContext,
  AgentTurnContextHistoryTurn,
  AgentTurnErrorCode,
  AgentTurnRunnerPort,
  AgentTurnStatus,
  BeginAgentToolCallResult,
  CompleteAgentTurnResult,
  FailAgentTurnResult,
  LoadAgentTurnContextResult,
  LoadAgentTurnControlResult,
  RecordAgentTurnStepResult,
  RequestAgentTurnCommand,
  RequestAgentTurnResult,
  SettleAgentToolCallResult,
  StopAgentTurnResult,
} from "@provena/application";

import { TestClock, testUuid } from "./clock.ts";

const leaseMilliseconds = 330_000;

export type FakeStoredTurn = {
  readonly conversationId: string;
  readonly idempotencyKey: string;
  errorCode: AgentTurnErrorCode | null;
  readonly id: string;
  inputTokens: number;
  leaseExpiresAt: number | null;
  outputTokens: number;
  readonly retryOfTurnId: string | null;
  runnerToken: string | null;
  readonly sequence: number;
  status: AgentTurnStatus;
  stepCount: number;
  toolCallCount: number;
};

export type FakeStoredMessage = {
  readonly author: "assistant" | "member";
  providerState: AgentJsonValue | null;
  readonly stepIndex: number | null;
  status: "cancelled" | "complete" | "streaming";
  text: string;
  readonly turnId: string;
};

export type FakeStoredToolCall = {
  inputJson: AgentJsonObject;
  modelResultJson: AgentJsonValue | null;
  outcomeReason: string | null;
  readonly providerCallId: string;
  resultJson: AgentJsonValue | null;
  resultKind: string | null;
  status: AgentToolCallStatus;
  subjectPersonIds: readonly string[];
  readonly toolCallId: string;
  readonly toolName: string;
  readonly turnId: string;
};

type Refusal = Extract<
  RequestAgentTurnResult,
  { outcome: string } & Record<never, never>
>["outcome"];

export type FakeAgentTurnStoreOptions = Readonly<{
  clock?: TestClock;
  /** Company names by id for the context the model sees; others read "Fake Company". */
  companyNames?: Readonly<Record<string, string>>;
  /** The Member's display name, as the context door returns it. */
  displayName?: string | null;
  /** The prompt a started turn carries; the default is a stand-in. */
  prompt?: Readonly<{
    model: string;
    reasoningEffort: string | null;
    template: string;
  }>;
  /** Role titles by id for the context the model sees; others read "Fake Role". */
  roleTitles?: Readonly<Record<string, string>>;
  /** Answers every request with this refusal and writes nothing. */
  refuseWith?: Exclude<Refusal, "replayed" | "started">;
}>;

/**
 * An in-memory agent turn store with the PRO-570 runner fence: only the holder
 * of a turn's token may write it, and only until its lease ends or the Member
 * stops it. It records every write so a test can assert what was saved, and it
 * stands in for the database in web handler tests. The real doors are proven by
 * the database tests and the local runtime script.
 */
export class FakeAgentTurnStore
  implements AgentTurnRunnerPort, Pick<AgentConversationPort, "stopAgentTurn">
{
  readonly clock: TestClock;
  readonly messages: FakeStoredMessage[] = [];
  /** The history each successful context load returned, by turn. */
  readonly contextLoads: {
    readonly full: number;
    readonly stubs: number;
    readonly turnId: string;
  }[] = [];
  readonly requests: RequestAgentTurnCommand[] = [];
  readonly toolCalls: FakeStoredToolCall[] = [];
  readonly turns: FakeStoredTurn[] = [];
  /** Doors that should throw, by name, to rehearse a database outage. */
  readonly throwOn = new Set<keyof AgentTurnRunnerPort | "stopAgentTurn">();
  /** Every door call, in order, as `name` only. */
  readonly doorCalls: string[] = [];
  readonly #conversations = new Map<
    string,
    { companyId: string | null; ownerMemberId: string; roleId: string | null }
  >();
  readonly #companyNames: Readonly<Record<string, string>>;
  readonly #displayName: string | null;
  readonly #prompt: NonNullable<FakeAgentTurnStoreOptions["prompt"]>;
  readonly #refuseWith: FakeAgentTurnStoreOptions["refuseWith"];
  readonly #roleTitles: Readonly<Record<string, string>>;
  #sequence = 100;

  constructor(options: FakeAgentTurnStoreOptions = {}) {
    this.clock =
      options.clock ?? new TestClock(new Date("2026-11-13T09:00:00Z"));
    this.#companyNames = options.companyNames ?? {};
    this.#displayName = options.displayName ?? "Fake Member";
    this.#prompt = options.prompt ?? {
      model: "fake-model",
      reasoningEffort: "low",
      template: "FAKE PROMPT",
    };
    this.#roleTitles = options.roleTitles ?? {};
    this.#refuseWith = options.refuseWith;
  }

  #nextId(): string {
    this.#sequence += 1;
    return testUuid(this.#sequence);
  }

  #door(name: keyof AgentTurnRunnerPort | "stopAgentTurn"): void {
    this.doorCalls.push(name);
    if (this.throwOn.has(name)) throw new Error("fake door unavailable");
  }

  /** The lease passes now: the next door touch sees the turn as stale. */
  expireLease(turnId: string): void {
    const turn = this.turns.find((candidate) => candidate.id === turnId);
    if (turn !== undefined)
      turn.leaseExpiresAt = this.clock.now().getTime() - 1;
  }

  turn(turnId: string): FakeStoredTurn {
    const turn = this.turns.find((candidate) => candidate.id === turnId);
    if (turn === undefined) throw new Error("unknown fake turn");
    return turn;
  }

  /** Marks expired running turns of the conversation interrupted, as the doors do. */
  #interruptExpired(conversationId: string): void {
    const now = this.clock.now().getTime();
    for (const turn of this.turns) {
      if (
        turn.conversationId === conversationId &&
        turn.status === "running" &&
        turn.leaseExpiresAt !== null &&
        turn.leaseExpiresAt <= now
      )
        this.#close(turn, "interrupted", null);
    }
  }

  #close(
    turn: FakeStoredTurn,
    status: Exclude<AgentTurnStatus, "running">,
    errorCode: AgentTurnErrorCode | null,
  ): void {
    turn.status = status;
    turn.errorCode = errorCode;
    turn.runnerToken = null;
    turn.leaseExpiresAt = null;
    for (const message of this.messages) {
      if (message.turnId === turn.id && message.status === "streaming")
        message.status = status === "succeeded" ? "complete" : "cancelled";
    }
    for (const call of this.toolCalls) {
      if (call.turnId === turn.id && call.status === "running") {
        call.status = "cancelled";
        call.outcomeReason =
          status === "cancelled"
            ? "turn_stopped"
            : status === "interrupted"
              ? "turn_interrupted"
              : "turn_failed";
      }
    }
  }

  /** The turn when the command holds its fence, else null. */
  #fenced(command: {
    runnerToken: string;
    turnId: string;
  }): FakeStoredTurn | null {
    const turn = this.turns.find(
      (candidate) => candidate.id === command.turnId,
    );
    if (turn === undefined) return null;
    this.#interruptExpired(turn.conversationId);
    return turn.status === "running" && turn.runnerToken === command.runnerToken
      ? turn
      : null;
  }

  requestAgentTurn: AgentTurnRunnerPort["requestAgentTurn"] = async (
    command,
  ) => {
    this.#door("requestAgentTurn");
    this.requests.push(command);
    if (this.#refuseWith !== undefined)
      return { outcome: this.#refuseWith } as RequestAgentTurnResult;
    const replay = this.turns.find(
      (turn) => turn.idempotencyKey === command.idempotencyKey,
    );
    if (replay !== undefined)
      return {
        conversationId: replay.conversationId,
        outcome: "replayed",
        turnId: replay.id,
        turnSequence: replay.sequence,
        turnStatus: replay.status,
      };
    let conversationId = command.conversationId;
    if (conversationId === null) {
      conversationId = this.#nextId();
      this.#conversations.set(conversationId, {
        companyId: command.focusCompanyId,
        ownerMemberId: command.actorMemberId,
        roleId: command.focusRoleId,
      });
    } else {
      const conversation = this.#conversations.get(conversationId);
      if (conversation?.ownerMemberId !== command.actorMemberId)
        return { outcome: "not_found" };
      this.#interruptExpired(conversationId);
      if (
        this.turns.some(
          (turn) =>
            turn.conversationId === conversationId && turn.status === "running",
        )
      )
        return { outcome: "turn_in_progress" };
    }
    const sequence =
      this.turns.filter((turn) => turn.conversationId === conversationId)
        .length + 1;
    const turn: FakeStoredTurn = {
      conversationId,
      idempotencyKey: command.idempotencyKey,
      errorCode: null,
      id: this.#nextId(),
      inputTokens: 0,
      leaseExpiresAt: this.clock.now().getTime() + leaseMilliseconds,
      outputTokens: 0,
      retryOfTurnId: command.retryOfTurnId,
      runnerToken: this.#nextId(),
      sequence,
      status: "running",
      stepCount: 0,
      toolCallCount: 0,
    };
    this.turns.push(turn);
    if (command.messageText !== null)
      this.messages.push({
        author: "member",
        providerState: null,
        status: "complete",
        stepIndex: null,
        text: command.messageText,
        turnId: turn.id,
      });
    return {
      conversationId,
      leaseExpiresAt: new Date(turn.leaseExpiresAt ?? 0),
      outcome: "started",
      prompt: {
        model: this.#prompt.model,
        provider: "fake",
        reasoningEffort: this.#prompt.reasoningEffort,
        template: this.#prompt.template,
        versionId: testUuid(9),
      },
      runnerToken: turn.runnerToken ?? "",
      turnId: turn.id,
      turnSequence: sequence,
    };
  };

  recordAgentTurnStep: AgentTurnRunnerPort["recordAgentTurnStep"] = async (
    command,
  ): Promise<RecordAgentTurnStepResult> => {
    this.#door("recordAgentTurnStep");
    const turn = this.#fenced(command);
    if (turn === null) return { outcome: "stale" };
    let message = this.messages.find(
      (candidate) =>
        candidate.turnId === turn.id &&
        candidate.stepIndex === command.stepIndex,
    );
    if (message === undefined) {
      message = {
        author: "assistant",
        providerState: null,
        status: "streaming",
        stepIndex: command.stepIndex,
        text: "",
        turnId: turn.id,
      };
      this.messages.push(message);
    }
    message.text = command.assistantText;
    message.providerState = command.providerStateJson;
    if (command.final) {
      message.status = "complete";
      turn.stepCount += 1;
      turn.inputTokens += command.inputTokens;
      turn.outputTokens += command.outputTokens;
    }
    return {
      messageId: testUuid(5000 + this.messages.indexOf(message)),
      messageOrdinal: this.messages.indexOf(message) + 1,
      outcome: "recorded",
    };
  };

  beginAgentToolCall: AgentTurnRunnerPort["beginAgentToolCall"] = async (
    command,
  ): Promise<BeginAgentToolCallResult> => {
    this.#door("beginAgentToolCall");
    const turn = this.#fenced(command);
    if (turn === null) return { outcome: "stale" };
    const existing = this.toolCalls.find(
      (call) => call.toolCallId === command.toolCallId,
    );
    if (existing !== undefined)
      return {
        outcome: "replayed",
        toolCallId: existing.toolCallId,
        toolCallOrdinal: this.toolCalls.indexOf(existing) + 1,
        toolCallStatus: existing.status,
      };
    if (turn.toolCallCount >= 16) return { outcome: "limit_reached" };
    turn.toolCallCount += 1;
    this.toolCalls.push({
      inputJson: command.inputJson,
      modelResultJson: null,
      outcomeReason: null,
      providerCallId: command.providerCallId,
      resultJson: null,
      resultKind: null,
      status: "running",
      subjectPersonIds: [],
      toolCallId: command.toolCallId,
      toolName: command.toolName,
      turnId: turn.id,
    });
    return {
      outcome: "begun",
      toolCallId: command.toolCallId,
      toolCallOrdinal: this.toolCalls.length,
      toolCallStatus: "running",
    };
  };

  settleAgentToolCall: AgentTurnRunnerPort["settleAgentToolCall"] = async (
    command,
  ): Promise<SettleAgentToolCallResult> => {
    this.#door("settleAgentToolCall");
    const turn = this.#fenced(command);
    if (turn === null) return { outcome: "stale" };
    const call = this.toolCalls.find(
      (candidate) =>
        candidate.toolCallId === command.toolCallId &&
        candidate.turnId === turn.id,
    );
    if (call === undefined) return { outcome: "not_found" };
    if (call.status !== "running")
      return {
        outcome: "already_settled",
        toolCallId: call.toolCallId,
        toolCallStatus: call.status,
      };
    call.status = command.status;
    call.outcomeReason = command.outcomeReason;
    call.resultKind = command.resultKind;
    call.resultJson = command.resultJson;
    call.modelResultJson = command.modelResultJson;
    call.subjectPersonIds = command.subjectPersonIds;
    return {
      outcome: "settled",
      toolCallId: call.toolCallId,
      toolCallStatus: call.status,
    };
  };

  completeAgentTurn: AgentTurnRunnerPort["completeAgentTurn"] = async (
    command,
  ): Promise<CompleteAgentTurnResult> => {
    this.#door("completeAgentTurn");
    const turn = this.#fenced(command);
    if (turn === null) return { outcome: "stale" };
    if (
      this.toolCalls.some(
        (call) => call.turnId === turn.id && call.status === "running",
      )
    )
      return { outcome: "tool_call_open" };
    this.#close(turn, "succeeded", null);
    return { outcome: "completed" };
  };

  failAgentTurn: AgentTurnRunnerPort["failAgentTurn"] = async (
    command,
  ): Promise<FailAgentTurnResult> => {
    this.#door("failAgentTurn");
    const turn = this.#fenced(command);
    if (turn === null) return { outcome: "stale" };
    this.#close(turn, "failed", command.errorCode);
    return { outcome: "failed" };
  };

  loadAgentTurnControl: AgentTurnRunnerPort["loadAgentTurnControl"] = async (
    command,
  ): Promise<LoadAgentTurnControlResult> => {
    this.#door("loadAgentTurnControl");
    const turn = this.turns.find(
      (candidate) => candidate.id === command.turnId,
    );
    if (turn === undefined) return { outcome: "not_found" };
    if (turn.status === "cancelled") return { outcome: "stopped" };
    const fenced = this.#fenced(command);
    return fenced === null
      ? { outcome: "stale" }
      : {
          leaseExpiresAt: new Date(fenced.leaseExpiresAt ?? 0),
          outcome: "running",
        };
  };

  loadAgentTurnContext: AgentTurnRunnerPort["loadAgentTurnContext"] = async (
    command,
  ): Promise<LoadAgentTurnContextResult> => {
    this.#door("loadAgentTurnContext");
    const turn = this.turns.find(
      (candidate) => candidate.id === command.turnId,
    );
    if (turn === undefined) return { outcome: "not_found" };
    if (turn.status === "cancelled") return { outcome: "stopped" };
    if (this.#fenced(command) === null) return { outcome: "stale" };
    const conversation = this.#conversations.get(turn.conversationId);
    if (conversation === undefined) return { outcome: "not_found" };
    const root = this.#rootOf(turn);
    const memberText = this.messages.find(
      (message) => message.turnId === root.id && message.author === "member",
    )?.text;
    if (memberText === undefined) return { outcome: "not_found" };
    const earlier = this.turns
      .filter(
        (candidate) =>
          candidate.conversationId === turn.conversationId &&
          candidate.sequence < turn.sequence &&
          candidate.status !== "running" &&
          !this.turns.some((retry) => retry.retryOfTurnId === candidate.id),
      )
      .sort((left, right) => right.sequence - left.sequence)
      .slice(0, command.maxTurns);
    const history: AgentTurnContextHistoryTurn[] = earlier.map(
      (candidate, index) =>
        this.#historyTurn(candidate, index < command.fullTurns),
    );
    const context: AgentTurnContext = {
      conversation: {
        companyId: conversation.companyId,
        companyName:
          conversation.companyId === null
            ? null
            : (this.#companyNames[conversation.companyId] ?? "Fake Company"),
        id: turn.conversationId,
        roleId: conversation.roleId,
        roleTitle:
          conversation.roleId === null
            ? null
            : (this.#roleTitles[conversation.roleId] ?? "Fake Role"),
      },
      history,
      member: { displayName: this.#displayName },
      systemNotes: [],
      turn: {
        id: turn.id,
        memberText,
        retryOfTurnId: turn.retryOfTurnId,
        sequence: turn.sequence,
      },
    };
    this.contextLoads.push({
      full: history.filter((entry) => entry.full).length,
      stubs: history.filter((entry) => !entry.full).length,
      turnId: turn.id,
    });
    return { context, outcome: "loaded" };
  };

  #rootOf(turn: FakeStoredTurn): FakeStoredTurn {
    let current = turn;
    while (current.retryOfTurnId !== null)
      current = this.turn(current.retryOfTurnId);
    return current;
  }

  #historyTurn(
    turn: FakeStoredTurn,
    full: boolean,
  ): AgentTurnContextHistoryTurn {
    const cut = (value: string) =>
      full ? value : Array.from(value).slice(0, 600).join("");
    const assistant = this.messages
      .filter(
        (message) =>
          message.turnId === turn.id && message.author === "assistant",
      )
      .map((message, order) => ({
        order: order * 2,
        item: {
          author: "assistant" as const,
          kind: "message" as const,
          ordinal: 0,
          providerState: full ? message.providerState : null,
          status: message.status,
          stepIndex: message.stepIndex ?? 0,
          text: cut(message.text),
        },
      }));
    const tools = this.toolCalls
      .filter((call) => call.turnId === turn.id)
      .map((call, order) => ({
        order: order * 2 + 1,
        item: {
          input: full ? call.inputJson : null,
          kind: "tool_call" as const,
          modelResult: full ? call.modelResultJson : null,
          ordinal: 0,
          outcomeReason: call.outcomeReason,
          providerCallId: call.providerCallId,
          resultKind: call.resultKind,
          status: call.status,
          toolName: call.toolName,
        },
      }));
    const items = [...assistant, ...tools]
      .sort((left, right) => left.order - right.order)
      .map((entry, index) => ({ ...entry.item, ordinal: index + 1 }));
    return {
      full,
      items,
      memberText: cut(
        this.messages.find(
          (message) =>
            message.turnId === this.#rootOf(turn).id &&
            message.author === "member",
        )?.text ?? "",
      ),
      sequence: turn.sequence,
      status: turn.status,
      turnId: turn.id,
    };
  }

  stopAgentTurn: AgentConversationPort["stopAgentTurn"] = async (
    command,
  ): Promise<StopAgentTurnResult> => {
    this.#door("stopAgentTurn");
    const turn = this.turns.find(
      (candidate) => candidate.id === command.turnId,
    );
    const conversation =
      turn === undefined
        ? undefined
        : this.#conversations.get(turn.conversationId);
    if (
      turn === undefined ||
      conversation?.ownerMemberId !== command.actorMemberId
    )
      return { outcome: "not_found" };
    this.#interruptExpired(turn.conversationId);
    if (turn.status === "cancelled")
      return { outcome: "already_stopped", turnStatus: "cancelled" };
    if (turn.status !== "running")
      return { outcome: "already_settled", turnStatus: turn.status };
    this.#close(turn, "cancelled", null);
    return { outcome: "stopped", turnStatus: "cancelled" };
  };
}
