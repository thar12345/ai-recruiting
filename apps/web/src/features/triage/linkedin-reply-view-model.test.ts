import type { LinkedInTriageReplySend } from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  linkedInReplyBodyLength,
  linkedInReplyBodyProblem,
  normalizeLinkedInReplyBody,
  toLinkedInReplyNotSentReason,
  toLinkedInReplyPanel,
  type LinkedInReplyStateRecord,
} from "./linkedin-reply-view-model";

const messageId = "88888888-8888-4888-8888-888888888888";

function send(
  overrides: Partial<LinkedInTriageReplySend> = {},
): LinkedInTriageReplySend {
  return {
    acceptedAt: null,
    authorMemberId: "22222222-2222-4222-8222-222222222222",
    authorName: "Ana Member",
    bodyText: "Thanks, Tuesday works.",
    completedAt: null,
    confirmedAt: null,
    createdAt: "2026-11-23T10:00:00.000Z",
    failureCode: null,
    possibleDispatchAt: null,
    refusalCode: null,
    sendId: "77777777-7777-4777-8777-777777777777",
    sentMessageId: null,
    state: "queued",
    unknownCode: null,
    ...overrides,
  };
}

function record(
  overrides: Partial<LinkedInReplyStateRecord> = {},
): LinkedInReplyStateRecord {
  return {
    composer: { available: true, refusalCode: null },
    latestMessageId: messageId,
    lockVersion: 4,
    originalSenderName: "Hana Manager",
    sends: [],
    ...overrides,
  };
}

function blockOf(panel: ReturnType<typeof toLinkedInReplyPanel>) {
  if (panel.status !== "ready") throw new Error("expected a ready panel");
  return panel.block;
}

describe("toLinkedInReplyPanel", () => {
  it("offers the composer only when the gate is on and the read allows it", () => {
    expect(toLinkedInReplyPanel(record(), true)).toEqual({
      block: null,
      latestMessageId: messageId,
      lockVersion: 4,
      originalSenderDisplayName: "Hana Manager",
      sends: [],
      status: "ready",
    });
  });

  it("says the gate first, whatever else the read said", () => {
    expect(
      blockOf(
        toLinkedInReplyPanel(
          record({
            composer: { available: false, refusalCode: "person_suppressed" },
            sends: [send({ state: "unknown" })],
          }),
          false,
        ),
      ),
    ).toBe("reply_disabled");
  });

  it("names the authority stub truthfully while dispatch is blocked", () => {
    expect(
      blockOf(
        toLinkedInReplyPanel(
          record({
            composer: {
              available: false,
              refusalCode: "authority_unavailable",
            },
          }),
          true,
        ),
      ),
    ).toBe("authority_unavailable");
  });

  it.each([
    "thread_unmatched",
    "thread_closed",
    "send_in_flight",
    "thread_binding_unproven",
    "history_unavailable",
    "original_sender_unavailable",
    "sender_incident_open",
    "person_suppressed",
    "inbound_unreviewed",
    "thread_contested",
    "authority_unavailable",
  ] as const)("keeps the read's %s refusal", (refusalCode) => {
    expect(
      blockOf(
        toLinkedInReplyPanel(
          record({ composer: { available: false, refusalCode } }),
          true,
        ),
      ),
    ).toBe(refusalCode);
  });

  it("blocks on an unknown send before any other refusal (decision 3)", () => {
    expect(
      blockOf(
        toLinkedInReplyPanel(
          record({
            composer: {
              available: false,
              refusalCode: "authority_unavailable",
            },
            sends: [send({ possibleDispatchAt: "x", state: "unknown" })],
          }),
          true,
        ),
      ),
    ).toBe("send_outcome_unknown");
  });

  it("does not block on an unresolved send once the sweep handed it to a task", () => {
    expect(
      blockOf(
        toLinkedInReplyPanel(
          record({ sends: [send({ state: "unresolved" })] }),
          true,
        ),
      ),
    ).toBeNull();
  });

  it.each(["queued", "claimed", "dispatching"] as const)(
    "treats a %s send as in flight even if the read missed it",
    (state) => {
      expect(
        blockOf(
          toLinkedInReplyPanel(record({ sends: [send({ state })] }), true),
        ),
      ).toBe("send_in_flight");
    },
  );

  it("never reads an unavailable composer without a code as available", () => {
    expect(
      blockOf(
        toLinkedInReplyPanel(
          record({
            composer: { available: false, refusalCode: null } as never,
          }),
          true,
        ),
      ),
    ).toBe("state_unavailable");
  });

  it.each([
    ["queued", "sending"],
    ["claimed", "sending"],
    ["dispatching", "sending"],
    ["accepted", "sent"],
    ["confirmed", "delivered"],
    ["unknown", "maybe_sent"],
    ["unresolved", "maybe_sent"],
    ["refused", "not_sent"],
    ["failed", "not_sent"],
  ] as const)("draws a %s send as %s", (state, bubble) => {
    const panel = toLinkedInReplyPanel(
      record({ sends: [send({ sentMessageId: messageId, state })] }),
      true,
    );
    const view = panel.status === "ready" ? panel.sends[0] : undefined;
    expect(view?.bubble).toBe(bubble);
    // Only a send HeyReach accepted is tied to a thread message.
    expect(view?.sentMessageId).toBe(
      bubble === "sent" || bubble === "delivered" ? messageId : null,
    );
  });
});

describe("toLinkedInReplyNotSentReason", () => {
  it.each([
    ["original_sender_unavailable", null, "original_sender_unavailable"],
    ["sender_incident_open", null, "sender_incident_open"],
    ["send_expired", null, "expired"],
    ["thread_changed", null, "thread_changed"],
    ["some_future_code", null, "could_not_send"],
    [null, "provider_rate_limited", "rate_limited"],
    [null, "provider_unauthorized", "provider_refused"],
    [null, "provider_not_found", "provider_refused"],
    [null, "heyreach_reply_deadline_expired_before_call", "could_not_send"],
    [null, null, "could_not_send"],
  ] as const)("reads %s / %s as %s", (refusal, failure, reason) => {
    expect(
      toLinkedInReplyNotSentReason(
        refusal as LinkedInTriageReplySend["refusalCode"],
        failure,
      ),
    ).toBe(reason);
  });
});

describe("LinkedIn reply body", () => {
  it("normalises as the door does: NFC, CR and CRLF to LF, spaces and newlines trimmed", () => {
    expect(normalizeLinkedInReplyBody(" \n Café\r\nok\rthen \n ")).toBe(
      "Café\nok\nthen",
    );
  });

  it("counts Unicode code points, so a ZWJ emoji sequence is several", () => {
    // man, ZWJ, woman, ZWJ, girl: five code points, as SQL char_length counts.
    expect(
      linkedInReplyBodyLength("\u{1F468}\u200D\u{1F469}\u200D\u{1F467}"),
    ).toBe(5);
  });

  it("accepts 4,000 astral code points and refuses 4,001", () => {
    expect(linkedInReplyBodyLength("\u{1F600}".repeat(4_000))).toBe(4_000);
    expect(linkedInReplyBodyProblem("\u{1F600}".repeat(4_000))).toBeNull();
    expect(linkedInReplyBodyProblem("\u{1F600}".repeat(4_001))).toBe(
      "too_long",
    );
  });

  it("trims only spaces and newlines, and refuses only C0 controls but a newline, and DEL", () => {
    expect(normalizeLinkedInReplyBody("\u00a0hi\u00a0")).toBe("\u00a0hi\u00a0");
    expect(linkedInReplyBodyProblem("\u00a0hi")).toBeNull();
    expect(linkedInReplyBodyProblem("a\u0085b")).toBeNull();
    expect(linkedInReplyBodyProblem("a\u001fb")).toBe("control");
    expect(linkedInReplyBodyProblem("\tindented")).toBe("control");
  });

  it("counts characters after normalising", () => {
    expect(linkedInReplyBodyLength("  é  ")).toBe(1);
    expect(linkedInReplyBodyLength("😀")).toBe(1);
  });

  it.each([
    ["", "empty"],
    [" \r\n ", "empty"],
    ["x".repeat(4_001), "too_long"],
    ["a\tb", "control"],
    ["a\u0000b", "control"],
    ["a\u007fb", "control"],
    ["x".repeat(4_000), null],
    ["line one\nline two", null],
  ])("judges %#", (text, problem) => {
    expect(linkedInReplyBodyProblem(text)).toBe(problem);
  });
});
