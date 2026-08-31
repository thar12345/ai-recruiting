import { describe, expect, it } from "vitest";

import {
  outboxEventNames,
  outboxEventRegistry,
  validateOutboxEvent,
  type OutboxEventEnvelope,
} from "../src/index.js";

function envelope(
  overrides: Partial<OutboxEventEnvelope> = {},
): Record<string, unknown> {
  return {
    candidacyId: null,
    causationId: null,
    companyId: "5e0f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b",
    correlationId: "3f1a5c7e-9b2d-4a6f-8c11-0d2e4f6a8b3c",
    outboxEventId: "7c9e0d21-4b8a-4f3e-9a55-1b6c8d0e2f47",
    recordId: "7c9e0d21-4b8a-4f3e-9a55-1b6c8d0e2f47",
    roleId: null,
    schemaVersion: 1,
    ...overrides,
  };
}

describe("outbox event registry", () => {
  it("registers only the events this foundation produces or consumes", () => {
    expect(outboxEventNames).toEqual([
      "provena/outbox.scan.requested.v1",
      "provena/provider-command.execute.requested.v1",
      "provena/provider.reconcile.requested.v1",
      "provena/webhook.process.requested.v1",
    ]);
  });

  it("declares a lane for every entry so the alarms can classify a backlog", () => {
    for (const name of outboxEventNames) {
      expect(outboxEventRegistry[name].lane).toBeTypeOf("string");
    }
  });
});

describe("validateOutboxEvent", () => {
  it("accepts a registered event and reports its lane", () => {
    const result = validateOutboxEvent(
      "provena/provider-command.execute.requested.v1",
      1,
      envelope(),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.lane).toBe("interactive");
      expect(result.value.envelope.recordId).toBe(
        "7c9e0d21-4b8a-4f3e-9a55-1b6c8d0e2f47",
      );
    }
  });

  it("rejects an unregistered event name", () => {
    const result = validateOutboxEvent(
      "provena/unknown.requested.v1",
      1,
      envelope(),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("unknown_event_type");
    }
  });

  it("rejects an unsupported schema version rather than guessing", () => {
    const result = validateOutboxEvent(
      "provena/outbox.scan.requested.v1",
      2,
      envelope(),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("unsupported_schema_version");
    }
  });

  it("rejects an envelope with a missing identifier", () => {
    const withoutRecordId = Object.fromEntries(
      Object.entries(envelope()).filter(([key]) => key !== "recordId"),
    );
    const result = validateOutboxEvent(
      "provena/outbox.scan.requested.v1",
      1,
      withoutRecordId,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("invalid_event_payload");
      expect(result.error.paths).toContain("recordId");
    }
  });

  it("rejects a payload carrying personal data before it can be published", () => {
    const result = validateOutboxEvent(
      "provena/provider-command.execute.requested.v1",
      1,
      { ...envelope(), recipientEmail: "synthetic.candidate@example.com" },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("event_payload_contains_personal_data");
      expect(result.error.paths).toEqual(["recipientEmail"]);
    }
  });

  it("never echoes a rejected value back to the caller", () => {
    const result = validateOutboxEvent(
      "provena/provider-command.execute.requested.v1",
      1,
      {
        ...envelope(),
        messageBody: "Hi Dana, reaching out about the staff role.",
      },
    );
    expect(JSON.stringify(result)).not.toContain("Dana");
  });
});
