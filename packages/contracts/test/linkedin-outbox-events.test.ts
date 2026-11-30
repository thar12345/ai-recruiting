import { describe, expect, it } from "vitest";
import {
  genericOutboxEventNames,
  linkedInAdmissionRequestedEnvelopeSchema,
  linkedInAdmissionRequestedEventName,
  linkedInEnrollmentAdmittedEnvelopeSchema,
  linkedInEnrollmentAdmittedEventName,
  linkedInStagePrepareRequestedEnvelopeSchema,
  linkedInStagePrepareRequestedEventName,
  validateOutboxEvent,
} from "../src/index.ts";

const recordId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const envelope = {
  candidacyId: null,
  causationId: null,
  companyId: "33333333-3333-4333-8333-333333333333",
  correlationId: "44444444-4444-4444-8444-444444444444",
  outboxEventId: "55555555-5555-4555-8555-555555555555",
  recordId,
  roleId: "66666666-6666-4666-8666-666666666666",
  schemaVersion: 1,
};
const cases = [
  {
    name: linkedInAdmissionRequestedEventName,
    schema: linkedInAdmissionRequestedEnvelopeSchema,
    payload: { ...envelope, candidacyId: otherId, membershipId: recordId },
  },
  {
    name: linkedInEnrollmentAdmittedEventName,
    schema: linkedInEnrollmentAdmittedEnvelopeSchema,
    payload: { ...envelope, candidacyId: otherId, enrollmentId: recordId },
  },
  {
    name: linkedInStagePrepareRequestedEventName,
    schema: linkedInStagePrepareRequestedEnvelopeSchema,
    payload: { ...envelope, stageId: recordId },
  },
] as const;

for (const { name, schema, payload } of cases) {
  describe(name, () => {
    it("routes only validated identifiers through the integration lane", () => {
      expect(schema.parse(payload)).toEqual(payload);
      expect(validateOutboxEvent(name, 1, payload)).toMatchObject({
        ok: true,
        value: { lane: "integration" },
      });
      expect(genericOutboxEventNames).toContain(name);
      expect(
        schema.safeParse({
          ...payload,
          causationId: otherId,
        }).success,
      ).toBe(true);
    });

    it.each([
      "companyId",
      "roleId",
      "outboxEventId",
      "correlationId",
      "recordId",
    ] as const)("requires a valid nonnull %s", (field) => {
      for (const value of [null, "invalid"]) {
        expect(schema.safeParse({ ...payload, [field]: value }).success).toBe(
          false,
        );
      }
      const missing = Object.fromEntries(
        Object.entries(payload).filter(([key]) => key !== field),
      );
      expect(schema.safeParse(missing).success).toBe(false);
    });

    it("rejects version drift, mismatched durable identity and extra payload data", () => {
      for (const invalid of [
        { ...payload, schemaVersion: 2 },
        { ...payload, recordId: otherId },
        { ...payload, body: "Private recruiting copy" },
        { ...payload, profileUrl: "https://www.linkedin.com/in/synthetic/" },
        { ...payload, password: "synthetic-password" },
        { ...payload, providerAccountId: recordId },
      ]) {
        expect(validateOutboxEvent(name, 1, invalid)).toMatchObject({
          ok: false,
        });
      }
    });
  });
}

describe("role-level LinkedIn admission", () => {
  it("pins the durable record to the Role when no membership was selected", () => {
    const payload = {
      ...envelope,
      membershipId: null,
      recordId: envelope.roleId,
    };
    expect(
      linkedInAdmissionRequestedEnvelopeSchema.safeParse(payload).success,
    ).toBe(true);
    expect(
      linkedInAdmissionRequestedEnvelopeSchema.safeParse({
        ...payload,
        recordId,
      }).success,
    ).toBe(false);
  });

  it.each([
    [
      linkedInAdmissionRequestedEnvelopeSchema,
      { ...envelope, membershipId: null },
    ],
    [
      linkedInEnrollmentAdmittedEnvelopeSchema,
      { ...envelope, enrollmentId: null },
    ],
    [
      linkedInStagePrepareRequestedEnvelopeSchema,
      { ...envelope, stageId: null },
    ],
  ])("rejects an absent or invalid durable subject", (schema, payload) => {
    expect(schema.safeParse(payload).success).toBe(false);
    expect(schema.safeParse(envelope).success).toBe(false);
  });
});
