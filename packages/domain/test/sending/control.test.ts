import { describe, expect, it } from "vitest";
import {
  deriveSendingControlEffect,
  parseSendingControlFence,
  parseSendingControlIntent,
  planSendingControlSettlement,
  sameSendingControlIntent,
  sameSendingControlFence,
  type SendingControlIntent,
} from "../../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const intent: SendingControlIntent = {
  requestId: id(1),
  providerCampaignId: id(2),
  campaignId: id(3),
  roleId: id(4),
  companyId: id(5),
  sendingInboxId: id(6),
  providerConnectionId: id(7),
  controlOrdinal: 1,
  desiredGeneration: 1,
  subject: {
    kind: "provider_campaign_transition",
    id: id(8),
    transitionKind: "resume",
  },
  operation: "update",
  requestHash: "a".repeat(64),
};
const fence = {
  ownerToken: id(10),
  ownerGeneration: 1,
  effectToken: id(11),
  effectGeneration: 2,
  acquiredAt: 1000,
  expiresAt: 2000,
};

describe("immutable ordered control identity", () => {
  it("copies exact metadata and retains the existing single-UUID identity", () => {
    const parsed = parseSendingControlIntent(intent);
    expect(parsed).toEqual(intent);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(parsed?.subject).not.toBe(intent.subject);
    expect(deriveSendingControlEffect(intent)).toMatchObject({
      idempotencyKey: `v1|instantly_campaign_update|${id(8)}`,
      scope: "provider_effect:instantly",
    });
    expect(
      sameSendingControlIntent(intent, {
        ...intent,
        requestId: intent.requestId,
      }),
    ).toBe(true);
  });
  it.each([
    "requestId",
    "providerCampaignId",
    "campaignId",
    "roleId",
    "companyId",
    "sendingInboxId",
    "providerConnectionId",
  ])("rejects invalid %s", (key) =>
    expect(
      parseSendingControlIntent({ ...intent, [key]: "not-an-id" }),
    ).toBeNull(),
  );
  it.each([0, -1, 1.1, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity])(
    "refuses invalid queue/generation %s",
    (value) => {
      expect(
        parseSendingControlIntent({ ...intent, controlOrdinal: value }),
      ).toBeNull();
      expect(
        parseSendingControlIntent({ ...intent, desiredGeneration: value }),
      ).toBeNull();
    },
  );
  it.each([
    { requestHash: "" },
    { requestHash: "A".repeat(64) },
    { requestHash: "a".repeat(63) },
    { operation: "reset_counter" },
    { extra: "private" },
    { subject: { ...intent.subject, extra: true } },
  ])("refuses malformed/extra metadata %j", (delta) =>
    expect(parseSendingControlIntent({ ...intent, ...delta })).toBeNull(),
  );
  it("separates day configuration from a resume sequence update", () => {
    const day = {
      ...intent,
      requestId: id(20),
      subject: {
        kind: "provider_campaign_transition",
        id: id(21),
        transitionKind: "authorize_day",
      },
      operation: "configure_day",
    };
    expect(deriveSendingControlEffect(day)?.idempotencyKey).not.toBe(
      deriveSendingControlEffect(intent)?.idempotencyKey,
    );
    expect(
      parseSendingControlIntent({ ...intent, operation: "configure_day" }),
    ).toBeNull();
    expect(
      parseSendingControlIntent({ ...day, operation: "update" }),
    ).toBeNull();
  });
  it.each([
    ["create", "launch"],
    ["create", "join"],
    ["update", "resume"],
    ["configure_day", "authorize_day"],
    ["activate", "resume_sends"],
    ["pause", "halt"],
    ["pause", "stop"],
  ])("accepts the documented %s/%s pair", (operation, transitionKind) =>
    expect(
      parseSendingControlIntent({
        ...intent,
        operation,
        subject: { ...intent.subject, transitionKind },
      }),
    ).not.toBeNull(),
  );
  it("keeps release and repeat lead-control subjects distinct from the enrollment lifetime", () => {
    expect(
      deriveSendingControlEffect({
        ...intent,
        operation: "leads_add",
        subject: { kind: "send_release_batch", id: id(30) },
      })?.idempotencyKey,
    ).toBe(`v1|instantly_leads_add|${id(30)}`);
    for (const operation of ["lead_stop", "lead_resume"])
      expect(
        parseSendingControlIntent({
          ...intent,
          operation,
          subject: { kind: "enrollment_control_transition", id: id(31) },
        }),
      ).not.toBeNull();
    expect(
      parseSendingControlIntent({
        ...intent,
        operation: "activate",
        subject: { kind: "send_release_batch", id: id(30) },
      }),
    ).toBeNull();
    expect(
      parseSendingControlIntent({
        ...intent,
        operation: "lead_stop",
        subject: { kind: "sequence_enrollment", id: id(31) },
      }),
    ).toBeNull();
  });
  it.each([
    "ownerToken",
    "ownerGeneration",
    "effectToken",
    "effectGeneration",
    "acquiredAt",
    "expiresAt",
  ])("fences independent ownership operand %s", (key) => {
    const changed = {
      ...fence,
      [key]: typeof fence[key as keyof typeof fence] === "number" ? 5 : id(15),
    };
    expect(sameSendingControlFence(fence, changed)).toBe(false);
  });
  it("rejects missing, malformed and inverted leases", () => {
    expect(parseSendingControlFence(fence)).toEqual(fence);
    for (const delta of [
      { ownerToken: "bad" },
      { ownerGeneration: 0 },
      { effectGeneration: 1.2 },
      { expiresAt: 1000 },
      { expiresAt: NaN },
      { extra: true },
    ])
      expect(parseSendingControlFence({ ...fence, ...delta })).toBeNull();
  });
  it("retains unknown liability and prevents late evidence from projecting a newer generation", () => {
    expect(planSendingControlSettlement("ambiguous", true)).toEqual({
      projectCurrent: false,
      retainLiability: true,
      retryPermitted: false,
    });
    expect(planSendingControlSettlement("confirmed", false)).toEqual({
      projectCurrent: false,
      retainLiability: true,
      retryPermitted: false,
    });
    expect(planSendingControlSettlement("confirmed", true).projectCurrent).toBe(
      true,
    );
    for (const outcome of [
      "absent",
      "rejected_retryable",
      "not_dispatched",
    ] as const) {
      expect(planSendingControlSettlement(outcome, true).retryPermitted).toBe(
        true,
      );
      expect(planSendingControlSettlement(outcome, false).retryPermitted).toBe(
        false,
      );
    }
  });
});

describe("scoped shutdown has a distinct immutable pause-only subject", () => {
  it("uses the obligation ID for ordinary pause effect fencing", () => {
    const value = {
      ...intent,
      operation: "pause",
      subject: { kind: "scoped_sending_stop", id: id(50) },
    };
    expect(parseSendingControlIntent(value)).toEqual(value);
    expect(deriveSendingControlEffect(value)?.idempotencyKey).toBe(
      `v1|instantly_campaign_pause|${id(50)}`,
    );
  });
  it.each([
    "create",
    "update",
    "configure_day",
    "activate",
    "leads_add",
    "lead_stop",
    "lead_resume",
  ])("cannot use a shutdown obligation to perform %s", (operation) => {
    expect(
      parseSendingControlIntent({
        ...intent,
        operation,
        subject: { kind: "scoped_sending_stop", id: id(50) },
      }),
    ).toBeNull();
  });
});
