import type {
  MessageDraftFailureCode,
  MessageDrafterOutcome,
  MessageDrafterPort,
  ReplyClassificationFailureCode,
  ReplyClassifierOutcome,
  ReplyClassifierPort,
  SendingReplyOutcome,
  SendingReplyPort,
  SentReplyListOutcome,
  SentReplyObservation,
} from "@provena/application";
import { syntheticModelUsage } from "./model-usage.ts";

/**
 * The provider-facing failures an agent fake can reach by name. Each maps to
 * the code and retryability the OpenAI failure classifier assigns, so a worker
 * test sees exactly what production would record.
 */
type AgentFailureScenario =
  "credits_exhausted" | "rate_limited" | "refusal" | "timeout";

const namedFailures = Object.freeze({
  credits_exhausted: Object.freeze({
    errorCode: "provider_credits_exhausted",
    retryable: false,
  }),
  rate_limited: Object.freeze({
    errorCode: "provider_rate_limited",
    retryable: true,
  }),
  refusal: Object.freeze({ errorCode: "provider_refused", retryable: false }),
  timeout: Object.freeze({ errorCode: "provider_timeout", retryable: true }),
} as const);

export type ReplyClassifierFakeScenario =
  /** A schema-valid label and rationale. */
  | "success"
  /** Well-formed JSON the output schema rejects. */
  | "invalid_output"
  | AgentFailureScenario
  | Readonly<{
      errorCode: ReplyClassificationFailureCode;
      kind: "failure";
      retryable: boolean;
    }>;

/**
 * Schema-valid output whose text a domain door refuses or records, so a worker
 * test reaches each grounding outcome without a model. `markup` trips the reply
 * sanitiser; the three dangers trip both groundings; the proper noun is
 * recorded rather than refused.
 */
export const messageDrafterContentScenarioTexts = Object.freeze({
  compensation_figure: "The base salary for this role is $250,000.",
  disallowed_link: "You can read more at https://jobs.unrelated.example/role.",
  markup: "<p>Thanks for getting back to me.</p>",
  recipient_knowledge: "I noticed you have been hiring engineers lately.",
  unverified_proper_noun:
    "Leads platform work today and also mentored engineers at Northwind Traders.",
} as const);

export type MessageDrafterContentScenario =
  keyof typeof messageDrafterContentScenarioTexts;

export type MessageDrafterFakeScenario =
  /** Schema-valid plain text for whichever draft kind was asked for. */
  | "success"
  /** Well-formed JSON the output schema rejects. */
  | "invalid_output"
  | MessageDrafterContentScenario
  | AgentFailureScenario
  | Readonly<{
      errorCode: MessageDraftFailureCode;
      kind: "failure";
      retryable: boolean;
    }>;

export type SendingReplyFakeScenario = "accepted" | "ambiguous" | "rejected";

function failure<Code extends string>(
  scenario:
    | AgentFailureScenario
    | Readonly<{ errorCode: Code; kind: "failure"; retryable: boolean }>,
) {
  const named =
    typeof scenario === "object" ? scenario : namedFailures[scenario];
  return Object.freeze({
    errorCode: named.errorCode,
    outcome: "failed" as const,
    retryable: named.retryable,
  });
}

function isContentScenario(
  scenario: string,
): scenario is MessageDrafterContentScenario {
  return Object.hasOwn(messageDrafterContentScenarioTexts, scenario);
}

const usage = Object.freeze({
  inputTokenCount: 18,
  outputTokenCount: 12,
  usage: syntheticModelUsage(18, 12),
});

/** Deterministic fake used only through explicit test composition. */
export class FakeReplyClassifier implements ReplyClassifierPort {
  readonly requests: Parameters<ReplyClassifierPort["classify"]>[0][] = [];
  #scenario: ReplyClassifierFakeScenario;

  constructor(scenario: ReplyClassifierFakeScenario = "success") {
    this.#scenario = scenario;
  }

  setScenario(scenario: ReplyClassifierFakeScenario): void {
    this.#scenario = scenario;
  }

  classify: ReplyClassifierPort["classify"] = async (request) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    if (scenario === "success") {
      return Object.freeze({
        ...usage,
        outcome: "succeeded" as const,
        output: Object.freeze({
          label: "interested",
          rationale: "The candidate asks to book a call about the role.",
        }),
      }) satisfies ReplyClassifierOutcome;
    }
    if (scenario === "invalid_output") {
      return Object.freeze({
        ...usage,
        outcome: "succeeded" as const,
        output: Object.freeze({ label: "maybe", rationale: "" }),
      }) satisfies ReplyClassifierOutcome;
    }
    return failure(scenario) satisfies ReplyClassifierOutcome;
  };
}

/** Deterministic fake used only through explicit test composition. */
export class FakeMessageDrafter implements MessageDrafterPort {
  readonly requests: Parameters<MessageDrafterPort["draft"]>[0][] = [];
  #scenario: MessageDrafterFakeScenario;

  constructor(scenario: MessageDrafterFakeScenario = "success") {
    this.#scenario = scenario;
  }

  setScenario(scenario: MessageDrafterFakeScenario): void {
    this.#scenario = scenario;
  }

  draft: MessageDrafterPort["draft"] = async (request) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    if (scenario === "success") {
      return Object.freeze({
        ...usage,
        outcome: "succeeded" as const,
        output: Object.freeze({
          text:
            request.input.draftKind === "submission_note"
              ? "Leads platform work today and asked about the team's build system."
              : "Thanks for getting back to me. Happy to share more about the role.",
        }),
      }) satisfies MessageDrafterOutcome;
    }
    if (scenario === "invalid_output") {
      return Object.freeze({
        ...usage,
        outcome: "succeeded" as const,
        output: Object.freeze({ text: "" }),
      }) satisfies MessageDrafterOutcome;
    }
    if (typeof scenario === "string" && isContentScenario(scenario)) {
      return Object.freeze({
        ...usage,
        outcome: "succeeded" as const,
        output: Object.freeze({
          text: messageDrafterContentScenarioTexts[scenario],
        }),
      }) satisfies MessageDrafterOutcome;
    }
    return failure(scenario) satisfies MessageDrafterOutcome;
  };
}

/** Deterministic fake used only through explicit test composition. */
export class FakeSendingReplyPort implements SendingReplyPort {
  readonly requests: Parameters<SendingReplyPort["replyToEmail"]>[0][] = [];
  #scenario: SendingReplyFakeScenario;

  constructor(scenario: SendingReplyFakeScenario = "accepted") {
    this.#scenario = scenario;
  }

  setScenario(scenario: SendingReplyFakeScenario): void {
    this.#scenario = scenario;
  }

  readonly listRequests: Parameters<SendingReplyPort["listSentReplies"]>[0][] =
    [];
  /** What `listSentReplies` answers: one exhausted page, or unreadable. */
  sentHistory: readonly SentReplyObservation[] | "unavailable" = [];

  listSentReplies: SendingReplyPort["listSentReplies"] = async (request) => {
    this.listRequests.push(request);
    if (this.sentHistory === "unavailable") {
      return Object.freeze({ outcome: "unavailable" as const });
    }
    return Object.freeze({
      items: Object.freeze([...this.sentHistory]),
      nextCursor: null,
      outcome: "listed" as const,
    }) satisfies SentReplyListOutcome;
  };

  replyToEmail: SendingReplyPort["replyToEmail"] = async (request) => {
    this.requests.push(request);
    switch (this.#scenario) {
      case "accepted":
        // Derived from the request, and each identifier distinctly, so a
        // caller that carries the wrong one through — or none, having hard
        // coded the same constant on both sides — shows up as a mismatch
        // rather than passing on a value nothing could have produced.
        return Object.freeze({
          emailId: `synthetic-email-of-${request.replyToUuid}`,
          messageId: `<synthetic-reply-${request.replyToUuid}@provena.example>`,
          outcome: "accepted" as const,
          threadId: `synthetic-thread-of-${request.replyToUuid}`,
        }) satisfies SendingReplyOutcome;
      case "rejected":
        return Object.freeze({
          code: "provider_request_invalid",
          outcome: "rejected" as const,
        }) satisfies SendingReplyOutcome;
      case "ambiguous":
        return Object.freeze({
          code: "provider_timeout",
          outcome: "ambiguous" as const,
        }) satisfies SendingReplyOutcome;
    }
  };
}
