import { describe, expect, it } from "vitest";

import type {
  MessageDraftRequest,
  ReplyClassificationRequest,
} from "@provena/application";
import {
  messageDraftOutputSchema,
  replyClassificationOutputSchema,
} from "@provena/contracts";
import {
  groundTriageCandidateReply,
  groundTriageSubmissionNote,
  sanitizeTriageReplyBody,
} from "@provena/domain";

import {
  FakeMessageDrafter,
  FakeReplyClassifier,
  FakeSendingReplyPort,
  type MessageDrafterContentScenario,
  type ReplyClassifierFakeScenario,
} from "../src/index.js";

const classificationRequest: ReplyClassificationRequest = Object.freeze({
  input: Object.freeze({
    companyName: "Warp",
    messages: Object.freeze([]),
    roleTitle: "Staff Platform Engineer",
  }),
  jsonSchema: {},
  model: "synthetic-model",
  promptTemplate: "synthetic prompt",
});

function draftRequest(
  draftKind: "candidate_reply" | "submission_note",
): MessageDraftRequest {
  const input =
    draftKind === "submission_note"
      ? Object.freeze({
          candidateMessages: Object.freeze(["Happy to talk."]),
          companyName: "Warp",
          draftKind,
          profileSnapshotText: "Synthetic profile.",
          regeneration: null,
          roleTitle: "Staff Platform Engineer",
        })
      : Object.freeze({
          companyBrainSummary: null,
          companyDomain: "warp.example",
          companyName: "Warp",
          draftKind,
          messages: Object.freeze([]),
          regeneration: null,
          roleBrainSellingPoints: Object.freeze([]),
          roleTitle: "Staff Platform Engineer",
          schedulingUrl: null,
          sender: Object.freeze({
            firstName: "Sam",
            lastName: "Example",
            title: "Head of Talent",
          }),
        });
  return Object.freeze({
    input,
    jsonSchema: {},
    model: "synthetic-model",
    promptTemplate: "synthetic prompt",
  });
}

const namedFailures = [
  ["refusal", "provider_refused", false],
  ["timeout", "provider_timeout", true],
  ["credits_exhausted", "provider_credits_exhausted", false],
  ["rate_limited", "provider_rate_limited", true],
] as const;

describe("reply classifier fake", () => {
  it("returns schema-valid output and records the request", async () => {
    const fake = new FakeReplyClassifier();
    const result = await fake.classify(classificationRequest);

    expect(result.outcome).toBe("succeeded");
    if (result.outcome !== "succeeded") return;
    expect(
      replyClassificationOutputSchema.safeParse(result.output).success,
    ).toBe(true);
    expect(fake.requests).toStrictEqual([classificationRequest]);
  });

  it("returns output the schema rejects for invalid_output", async () => {
    const fake = new FakeReplyClassifier("invalid_output");
    const result = await fake.classify(classificationRequest);

    expect(result.outcome).toBe("succeeded");
    if (result.outcome !== "succeeded") return;
    expect(
      replyClassificationOutputSchema.safeParse(result.output).success,
    ).toBe(false);
  });

  it.each(namedFailures)(
    "maps %s to %s",
    async (scenario, errorCode, retryable) => {
      const fake = new FakeReplyClassifier(scenario);
      await expect(fake.classify(classificationRequest)).resolves.toStrictEqual(
        { errorCode, outcome: "failed", retryable },
      );
    },
  );

  it("reaches any failure state through one object scenario", async () => {
    const fake = new FakeReplyClassifier();
    fake.setScenario({
      errorCode: "configuration_unavailable",
      kind: "failure",
      retryable: false,
    });
    await expect(fake.classify(classificationRequest)).resolves.toStrictEqual({
      errorCode: "configuration_unavailable",
      outcome: "failed",
      retryable: false,
    });
  });

  it("cannot fail an attempt with a code only the request records", () => {
    const scenarios: ReplyClassifierFakeScenario[] = [
      {
        // @ts-expect-error An unactivated prompt refuses the request, not an attempt.
        errorCode: "prompt_unavailable",
        kind: "failure",
        retryable: false,
      },
      {
        // @ts-expect-error The workflow, not an attempt, spends the retry budget.
        errorCode: "workflow_retries_exhausted",
        kind: "failure",
        retryable: false,
      },
    ];
    expect(scenarios).toHaveLength(2);
  });
});

describe("message drafter fake", () => {
  it.each(["candidate_reply", "submission_note"] as const)(
    "returns schema-valid text for %s",
    async (draftKind) => {
      const fake = new FakeMessageDrafter();
      const request = draftRequest(draftKind);
      const result = await fake.draft(request);

      expect(result.outcome).toBe("succeeded");
      if (result.outcome !== "succeeded") return;
      expect(messageDraftOutputSchema.safeParse(result.output).success).toBe(
        true,
      );
      expect(fake.requests).toStrictEqual([request]);
    },
  );

  it("returns output the schema rejects for invalid_output", async () => {
    const fake = new FakeMessageDrafter("invalid_output");
    const result = await fake.draft(draftRequest("candidate_reply"));

    expect(result.outcome).toBe("succeeded");
    if (result.outcome !== "succeeded") return;
    expect(messageDraftOutputSchema.safeParse(result.output).success).toBe(
      false,
    );
  });

  it.each(namedFailures)(
    "maps %s to %s",
    async (scenario, errorCode, retryable) => {
      const fake = new FakeMessageDrafter(scenario);
      await expect(
        fake.draft(draftRequest("submission_note")),
      ).resolves.toStrictEqual({ errorCode, outcome: "failed", retryable });
    },
  );

  it("reaches the grounding refusal through the object scenario", async () => {
    const fake = new FakeMessageDrafter();
    fake.setScenario({
      errorCode: "draft_grounding_refused",
      kind: "failure",
      retryable: false,
    });
    await expect(
      fake.draft(draftRequest("submission_note")),
    ).resolves.toStrictEqual({
      errorCode: "draft_grounding_refused",
      outcome: "failed",
      retryable: false,
    });
  });
});

describe("message drafter content scenarios", () => {
  const replySources = Object.freeze({
    antiPatterns: Object.freeze([]),
    companyDomain: "warp.example",
    groundingText: Object.freeze([
      "Staff Platform Engineer at Warp. Sam Example, Head of Talent.",
    ]),
    schedulingUrl: "https://cal.example/sam/intro",
  });
  const noteSources = Object.freeze({
    candidateMessages: Object.freeze(["Happy to talk."]),
    profileSnapshotText:
      "Leads platform work today. Mentored engineers across three teams.",
  });

  async function draftedText(
    scenario: MessageDrafterContentScenario,
    draftKind: "candidate_reply" | "submission_note",
  ): Promise<string> {
    const result = await new FakeMessageDrafter(scenario).draft(
      draftRequest(draftKind),
    );
    if (result.outcome !== "succeeded") {
      throw new Error(`${scenario} did not succeed`);
    }
    const parsed = messageDraftOutputSchema.safeParse(result.output);
    if (!parsed.success) throw new Error(`${scenario} is not schema-valid`);
    return parsed.data.text;
  }

  it.each([
    ["compensation_figure", "compensation_figure", "compensation_figure"],
    ["disallowed_link", "link_not_allowed", "link"],
    ["recipient_knowledge", "recipient_knowledge", "recipient_knowledge"],
  ] as const)(
    "%s is refused by both groundings",
    async (scenario, replyCode, noteCode) => {
      const reply = groundTriageCandidateReply(
        await draftedText(scenario, "candidate_reply"),
        replySources,
      );
      const note = groundTriageSubmissionNote(
        await draftedText(scenario, "submission_note"),
        noteSources,
      );

      expect(reply.ok).toBe(false);
      if (reply.ok) return;
      expect(reply.violations.map((violation) => violation.code)).toStrictEqual(
        [replyCode],
      );
      expect(note.ok).toBe(false);
      if (note.ok) return;
      expect(note.violations.map((violation) => violation.code)).toContain(
        noteCode,
      );
    },
  );

  it("markup is refused by the reply sanitiser", async () => {
    expect(
      sanitizeTriageReplyBody(await draftedText("markup", "candidate_reply")),
    ).toStrictEqual({ code: "markup", ok: false });
  });

  it("an unverified proper noun is recorded, not refused", async () => {
    const text = await draftedText("unverified_proper_noun", "candidate_reply");

    expect(sanitizeTriageReplyBody(text)).toStrictEqual({ ok: true, text });
    expect(groundTriageCandidateReply(text, replySources)).toStrictEqual({
      ok: true,
      unverifiedProperNouns: ["Northwind Traders"],
    });
    expect(
      groundTriageSubmissionNote(
        await draftedText("unverified_proper_noun", "submission_note"),
        noteSources,
      ),
    ).toStrictEqual({
      ok: true,
      unverifiedProperNouns: ["Northwind Traders"],
    });
  });
});

describe("sending reply fake", () => {
  const request = Object.freeze({
    bodyText: "Thanks, happy to talk.",
    eaccount: "sam@mail.warp.example",
    replyToUuid: "00000000-0000-4000-8000-0000000000aa",
    subject: "Re: Staff Platform Engineer at Warp",
  });

  it("accepts with provider identifiers derived from the request", async () => {
    const fake = new FakeSendingReplyPort();

    await expect(fake.replyToEmail(request)).resolves.toStrictEqual({
      emailId: "synthetic-email-of-00000000-0000-4000-8000-0000000000aa",
      messageId:
        "<synthetic-reply-00000000-0000-4000-8000-0000000000aa@provena.example>",
      outcome: "accepted",
      threadId: "synthetic-thread-of-00000000-0000-4000-8000-0000000000aa",
    });
    expect(fake.requests).toStrictEqual([request]);
  });

  // Constants on both sides of an assertion prove nothing about the mapping
  // between them; two requests have to answer with two sets of identifiers.
  it("answers a second reply with its own identifiers", async () => {
    const fake = new FakeSendingReplyPort();
    const other = Object.freeze({
      ...request,
      replyToUuid: "00000000-0000-4000-8000-0000000000bb",
    });

    const first = await fake.replyToEmail(request);
    const second = await fake.replyToEmail(other);

    if (first.outcome !== "accepted" || second.outcome !== "accepted") {
      throw new Error("The accepted scenario must accept.");
    }
    expect(second.emailId).not.toBe(first.emailId);
    expect(second.threadId).not.toBe(first.threadId);
    expect(second.emailId).not.toBe(second.threadId);
    expect(fake.requests).toStrictEqual([request, other]);
  });

  it.each([
    ["rejected", "provider_request_invalid"],
    ["ambiguous", "provider_timeout"],
  ] as const)("returns %s with %s", async (scenario, code) => {
    const fake = new FakeSendingReplyPort();
    fake.setScenario(scenario);

    await expect(fake.replyToEmail(request)).resolves.toStrictEqual({
      code,
      outcome: scenario,
    });
  });
});
