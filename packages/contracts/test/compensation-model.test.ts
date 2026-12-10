import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";

import {
  candidateCompensationModelOutputJsonSchema,
  candidateCompensationModelOutputSchema,
  candidateCompensationRequestedEnvelopeSchema,
  candidateCompensationRequestedEventName,
  validateOutboxEvent,
} from "../src/index.ts";

describe("compensation model boundary", () => {
  it("supports explicit abstention in strict JSON schema and runtime schema", () => {
    const validate = new Ajv({ strict: false }).compile(
      candidateCompensationModelOutputJsonSchema,
    );
    expect(validate({ estimate: null })).toBe(true);
    expect(
      candidateCompensationModelOutputSchema.safeParse({ estimate: null })
        .success,
    ).toBe(true);
    expect(validate({ estimate: null, extra: true })).toBe(false);
  });

  it("registers an identifiers-only bulk event", () => {
    const id = "00000000-0000-4000-8000-000000000901";
    const event = {
      candidacyId: null,
      causationId: null,
      companyId: null,
      correlationId: id,
      outboxEventId: id,
      recordId: id,
      roleId: null,
      schemaVersion: 1,
    };
    expect(
      validateOutboxEvent(candidateCompensationRequestedEventName, 1, event),
    ).toMatchObject({ ok: true, value: { lane: "bulk" } });
    expect(
      candidateCompensationRequestedEnvelopeSchema.safeParse({
        ...event,
        profileText: "private",
      }).success,
    ).toBe(false);
    expect(
      candidateCompensationRequestedEnvelopeSchema.safeParse({
        ...event,
        outboxEventId: null,
      }).success,
    ).toBe(false);
  });
});
