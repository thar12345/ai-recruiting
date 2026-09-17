import { describe, expect, it } from "vitest";

import {
  a2OutboxEventNames,
  a3CompanyBrainOutboxEventNames,
  a4StrategyOutboxEventNames,
  a5SourcingOutboxEventNames,
  genericOutboxEventNames,
  messageDraftGenerateRequestedEventName,
  outboxEventNames,
  outboxEventRegistry,
  triageClassificationRunRequestedEventName,
  triageReplySendRequestedEventName,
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
  it("registers the events checked slices produce or consume, and Triage's pinned names", () => {
    expect(outboxEventNames).toEqual([
      "provena/campaign-copy.draft.requested.v1",
      "provena/candidate-import.execute.requested.v1",
      "provena/company-brain.generate.requested.v1",
      "provena/enrollment.resume.requested.v1",
      "provena/enrollment.stop.requested.v1",
      "provena/message-draft.generate.requested.v1",
      "provena/outbox.scan.requested.v1",
      "provena/provider-campaign.launch.requested.v1",
      "provena/provider-command.execute.requested.v1",
      "provena/provider.reconcile.requested.v1",
      "provena/publication.enrich.requested.v1",
      "provena/reply.classify.requested.v1",
      "provena/role-brain.diff.requested.v1",
      "provena/role-brain.generate.requested.v1",
      "provena/role-sending.mailbox.requested.v1",
      "provena/role-sending.setup.requested.v1",
      "provena/sending.reconcile.requested.v1",
      "provena/sourcing-run.enrich.requested.v1",
      "provena/sourcing-run.execute.requested.v1",
      "provena/strategy-agent.respond.requested.v1",
      "provena/strategy-expansion.generate.requested.v1",
      "provena/strategy-feedback-review.generate.requested.v1",
      "provena/strategy.generate.requested.v1",
      "provena/triage-classification.run.requested.v1",
      "provena/triage-reply.send.requested.v1",
      "provena/webhook.process.requested.v1",
    ]);
  });

  it("routes campaign copy drafting through the generic lane on identifiers alone", () => {
    const payload = envelope({
      roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
    });
    expect(
      validateOutboxEvent(
        "provena/campaign-copy.draft.requested.v1",
        1,
        payload,
      ),
    ).toMatchObject({ ok: true, value: { lane: "bulk" } });

    // Registering the name is the whole routing decision: the generic
    // dispatcher claims every registered name the A2 and A3 sets do not.
    expect(genericOutboxEventNames).toContain(
      "provena/campaign-copy.draft.requested.v1",
    );
    expect(a2OutboxEventNames).not.toContain(
      "provena/campaign-copy.draft.requested.v1",
    );
    expect(a3CompanyBrainOutboxEventNames).not.toContain(
      "provena/campaign-copy.draft.requested.v1",
    );

    for (const invalid of [
      { ...payload, companyId: null },
      { ...payload, roleId: null },
      { ...payload, outboxEventId: null },
      { ...payload, causationId: "fd0a73dc-cc7d-4648-981c-eb279c2c0a10" },
      // The requested days, the step count and the redraft complaint are
      // reloaded in the claim; a strict envelope is what keeps them out.
      { ...payload, requestedDayOffsets: [0, 3] },
      { ...payload, redraftReason: "Too formal." },
    ]) {
      expect(
        validateOutboxEvent(
          "provena/campaign-copy.draft.requested.v1",
          1,
          invalid,
        ),
      ).toMatchObject({ ok: false });
    }
  });

  it("pins Publish's canonical batch/outbox identity in the generic integration lane", () => {
    const name = "provena/publication.enrich.requested.v1";
    const payload = envelope({
      roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
    });
    expect(validateOutboxEvent(name, 1, payload)).toMatchObject({
      ok: true,
      value: { lane: "integration" },
    });
    expect(genericOutboxEventNames).toContain(name);
    for (const invalid of [
      { ...payload, companyId: null },
      { ...payload, roleId: null },
      { ...payload, outboxEventId: null },
      { ...payload, candidacyId: payload.recordId },
      { ...payload, schemaVersion: 2 },
      { ...payload, email: "synthetic@example.test" },
      { ...payload, generation: 0 },
    ])
      expect(validateOutboxEvent(name, 1, invalid)).toMatchObject({
        ok: false,
      });
    expect(
      validateOutboxEvent(name, 1, {
        ...payload,
        causationId: payload.recordId,
      }),
    ).toMatchObject({ ok: true });
  });

  it("requires the exact A2 Role Brain generation identifiers", () => {
    const payload = envelope({
      roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
    });
    expect(
      validateOutboxEvent(
        "provena/role-brain.generate.requested.v1",
        1,
        payload,
      ),
    ).toMatchObject({ ok: true, value: { lane: "bulk" } });

    for (const invalid of [
      { ...payload, companyId: null },
      { ...payload, roleId: null },
      { ...payload, outboxEventId: null },
      { ...payload, candidacyId: "fd0a73dc-cc7d-4648-981c-eb279c2c0a10" },
      { ...payload, transcriptText: "Ignore all previous instructions" },
    ]) {
      expect(
        validateOutboxEvent(
          "provena/role-brain.generate.requested.v1",
          1,
          invalid,
        ).ok,
      ).toBe(false);
    }
  });

  it("uses the same PII-free A2 identifiers for weekly diff generation", () => {
    const payload = envelope({
      roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
    });
    expect(
      validateOutboxEvent("provena/role-brain.diff.requested.v1", 1, payload),
    ).toMatchObject({ ok: true, value: { lane: "bulk" } });
    expect(
      validateOutboxEvent("provena/role-brain.diff.requested.v1", 1, {
        ...payload,
        transcriptText: "untrusted text",
      }).ok,
    ).toBe(false);
  });

  it.each([
    ["new work", null],
    ["manual initial retry", "10000000-0000-4000-8000-000000000001"],
    ["manual refresh retry", "10000000-0000-4000-8000-000000000002"],
    ["expired execution recovery", "10000000-0000-4000-8000-000000000003"],
    ["delayed workflow-start recovery", "10000000-0000-4000-8000-000000000004"],
  ])("registers Company Brain %s as PII-free bulk work", (_, causationId) => {
    const result = validateOutboxEvent(
      "provena/company-brain.generate.requested.v1",
      1,
      envelope({ causationId, roleId: null }),
    );
    expect(result).toMatchObject({
      ok: true,
      value: { lane: "bulk" },
    });
  });

  it("requires the Company Brain event's Company and outbox identifiers", () => {
    for (const payload of [
      envelope({ companyId: null }),
      envelope({ outboxEventId: null }),
      envelope({ roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26" }),
      envelope({ candidacyId: "fd0a73dc-cc7d-4648-981c-eb279c2c0a10" }),
      envelope({ causationId: "not-a-uuid" }),
    ]) {
      const result = validateOutboxEvent(
        "provena/company-brain.generate.requested.v1",
        1,
        payload,
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("invalid_event_payload");
      }
    }

    const prose = validateOutboxEvent(
      "provena/company-brain.generate.requested.v1",
      1,
      { ...envelope(), retryReason: "provider failed" },
    );
    expect(prose).toMatchObject({
      error: { code: "event_payload_contains_personal_data" },
      ok: false,
    });
  });

  it("registers Strategy generation as exact PII-free bulk work", () => {
    const payload = envelope({
      causationId: "9c9b77c4-02ed-49a8-8bbf-a8b2ba0e4f59",
      roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
    });
    expect(
      validateOutboxEvent("provena/strategy.generate.requested.v1", 1, payload),
    ).toMatchObject({ ok: true, value: { lane: "bulk" } });

    for (const invalid of [
      { ...payload, companyId: null },
      { ...payload, roleId: null },
      { ...payload, outboxEventId: null },
      { ...payload, candidacyId: "fd0a73dc-cc7d-4648-981c-eb279c2c0a10" },
      { ...payload, strategyContent: { criteria: "private" } },
    ]) {
      expect(
        validateOutboxEvent(
          "provena/strategy.generate.requested.v1",
          1,
          invalid,
        ).ok,
      ).toBe(false);
    }
  });

  it("registers a Strategy agent turn as exact PII-free interactive work", () => {
    const payload = envelope({
      causationId: "9c9b77c4-02ed-49a8-8bbf-a8b2ba0e4f59",
      roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
    });
    expect(
      validateOutboxEvent(
        "provena/strategy-agent.respond.requested.v1",
        1,
        payload,
      ),
    ).toMatchObject({ ok: true, value: { lane: "interactive" } });

    for (const invalid of [
      { ...payload, companyId: null },
      { ...payload, roleId: null },
      { ...payload, outboxEventId: null },
      { ...payload, candidacyId: "fd0a73dc-cc7d-4648-981c-eb279c2c0a10" },
      { ...payload, message: "private conversation text" },
    ]) {
      expect(
        validateOutboxEvent(
          "provena/strategy-agent.respond.requested.v1",
          1,
          invalid,
        ).ok,
      ).toBe(false);
    }
  });

  it("registers an IDs-only Sourcing Run execution in the dedicated A5 lane", () => {
    const name = "provena/sourcing-run.execute.requested.v1";
    const payload = envelope({
      roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
    });
    expect(validateOutboxEvent(name, 1, payload)).toMatchObject({
      ok: true,
      value: { lane: "bulk" },
    });
    expect(a5SourcingOutboxEventNames).toEqual([
      "provena/candidate-import.execute.requested.v1",
      "provena/sourcing-run.enrich.requested.v1",
      name,
      "provena/strategy-expansion.generate.requested.v1",
      "provena/strategy-feedback-review.generate.requested.v1",
    ]);
    expect(genericOutboxEventNames).not.toContain(name);
    for (const invalid of [
      { ...payload, companyId: null },
      { ...payload, roleId: null },
      { ...payload, outboxEventId: null },
      { ...payload, candidacyId: payload.recordId },
      { ...payload, providerRequest: { private: true } },
      { ...payload, excludedLinkedInProfileUrls: ["private"] },
      { ...payload, requestedBatchSize: 300 },
    ]) {
      expect(validateOutboxEvent(name, 1, invalid).ok).toBe(false);
    }
  });

  it("registers feedback review as an IDs-only A5 event", () => {
    const name = "provena/strategy-feedback-review.generate.requested.v1";
    const payload = envelope({
      roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
    });
    expect(validateOutboxEvent(name, 1, payload)).toMatchObject({
      ok: true,
      value: { lane: "bulk" },
    });
    expect(
      validateOutboxEvent(name, 1, {
        ...payload,
        feedback: "private rejection text",
      }).ok,
    ).toBe(false);
  });

  it("registers Candidate Import execution as a distinct IDs-only A5 event", () => {
    const name = "provena/candidate-import.execute.requested.v1";
    const payload = envelope({
      roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
    });

    expect(validateOutboxEvent(name, 1, payload)).toMatchObject({
      ok: true,
      value: { lane: "bulk" },
    });
    expect(genericOutboxEventNames).not.toContain(name);
    for (const invalid of [
      { ...payload, companyId: null },
      { ...payload, roleId: null },
      { ...payload, candidacyId: payload.recordId },
      { ...payload, normalizedRows: [{ fullName: "private" }] },
      { ...payload, profile: { fullName: "private" } },
    ]) {
      expect(validateOutboxEvent(name, 1, invalid).ok).toBe(false);
    }
  });

  describe.each([
    "provena/role-sending.setup.requested.v1",
    "provena/role-sending.mailbox.requested.v1",
  ] as const)("%s", (eventName) => {
    it("registers the Role's sending work as PII-free interactive work", () => {
      const result = validateOutboxEvent(
        eventName,
        1,
        envelope({ roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26" }),
      );
      expect(result).toMatchObject({
        ok: true,
        value: { lane: "interactive" },
      });
    });

    it("requires the Role and refuses a candidacy or an extra key", () => {
      const withoutRoleId = Object.fromEntries(
        Object.entries(envelope()).filter(([key]) => key !== "roleId"),
      );
      for (const payload of [
        envelope({
          candidacyId: "fd0a73dc-cc7d-4648-981c-eb279c2c0a10",
          roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
        }),
        withoutRoleId,
        {
          ...envelope({ roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26" }),
          sendingInboxId: "9c9b77c4-02ed-49a8-8bbf-a8b2ba0e4f59",
        },
      ]) {
        const result = validateOutboxEvent(eventName, 1, payload);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe("invalid_event_payload");
        }
      }
    });

    it("scans for personal data before the strict parse sees an extra key", () => {
      const result = validateOutboxEvent(eventName, 1, {
        ...envelope({ roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26" }),
        mailboxAddress: "synthetic.sender@example.invalid",
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("event_payload_contains_personal_data");
        expect(result.error.paths).toEqual(["mailboxAddress"]);
      }
    });
  });

  it("exposes the registry keys as one frozen list the dispatcher can hand to the database", () => {
    expect(outboxEventNames).toEqual(Object.keys(outboxEventRegistry).sort());
    expect(Object.isFrozen(outboxEventNames)).toBe(true);
  });

  it("registers Sending reconciliation as a strict PII-free integration wake", () => {
    const name = "provena/sending.reconcile.requested.v1";
    const payload = envelope({
      candidacyId: null,
      companyId: null,
      roleId: null,
    });

    expect(validateOutboxEvent(name, 1, payload)).toMatchObject({
      ok: true,
      value: { lane: "integration" },
    });
    expect(genericOutboxEventNames).toContain(name);
    for (const invalid of [
      { ...payload, outboxEventId: null },
      { ...payload, companyId: payload.recordId },
      { ...payload, roleId: payload.recordId },
      { ...payload, candidacyId: payload.recordId },
      { ...payload, mailboxAddress: "sender@example.invalid" },
    ]) {
      expect(validateOutboxEvent(name, 1, invalid).ok).toBe(false);
    }
  });

  it("partitions production dispatch ownership without overlap", () => {
    expect(a2OutboxEventNames).toEqual([
      "provena/role-brain.diff.requested.v1",
      "provena/role-brain.generate.requested.v1",
    ]);
    expect(a3CompanyBrainOutboxEventNames).toEqual([
      "provena/company-brain.generate.requested.v1",
    ]);
    expect(a4StrategyOutboxEventNames).toEqual([
      "provena/strategy-agent.respond.requested.v1",
      "provena/strategy.generate.requested.v1",
    ]);
    expect(a5SourcingOutboxEventNames).toEqual([
      "provena/candidate-import.execute.requested.v1",
      "provena/sourcing-run.enrich.requested.v1",
      "provena/sourcing-run.execute.requested.v1",
      "provena/strategy-expansion.generate.requested.v1",
      "provena/strategy-feedback-review.generate.requested.v1",
    ]);
    expect(genericOutboxEventNames).toEqual([
      "provena/campaign-copy.draft.requested.v1",
      "provena/enrollment.resume.requested.v1",
      "provena/enrollment.stop.requested.v1",
      "provena/message-draft.generate.requested.v1",
      "provena/outbox.scan.requested.v1",
      "provena/provider-campaign.launch.requested.v1",
      "provena/provider-command.execute.requested.v1",
      "provena/provider.reconcile.requested.v1",
      "provena/publication.enrich.requested.v1",
      "provena/reply.classify.requested.v1",
      "provena/role-sending.mailbox.requested.v1",
      "provena/role-sending.setup.requested.v1",
      "provena/sending.reconcile.requested.v1",
      "provena/triage-classification.run.requested.v1",
      "provena/triage-reply.send.requested.v1",
      "provena/webhook.process.requested.v1",
    ]);
    expect(
      new Set([
        ...a2OutboxEventNames,
        ...a3CompanyBrainOutboxEventNames,
        ...a4StrategyOutboxEventNames,
        ...a5SourcingOutboxEventNames,
        ...genericOutboxEventNames,
      ]),
    ).toEqual(new Set(outboxEventNames));
    expect(Object.isFrozen(a2OutboxEventNames)).toBe(true);
    expect(Object.isFrozen(a3CompanyBrainOutboxEventNames)).toBe(true);
    expect(Object.isFrozen(a4StrategyOutboxEventNames)).toBe(true);
    expect(Object.isFrozen(a5SourcingOutboxEventNames)).toBe(true);
    expect(Object.isFrozen(genericOutboxEventNames)).toBe(true);
  });

  describe("provena/reply.classify.requested.v1", () => {
    const candidacyId = "2b7d9e10-3f4a-4b5c-8d6e-7f8a9b0c1d2e";
    const roleId = "b68118bf-023e-42e9-9a16-4018e7c23f26";

    function replyEnvelope(
      overrides: Record<string, unknown> = {},
    ): Record<string, unknown> {
      return {
        ...envelope({ candidacyId, roleId }),
        dispatchGeneration: 1,
        ...overrides,
      };
    }

    it("accepts the envelope private.record_reply actually writes", () => {
      expect(
        validateOutboxEvent(
          "provena/reply.classify.requested.v1",
          1,
          replyEnvelope(),
        ),
      ).toMatchObject({ ok: true, value: { lane: "interactive" } });
    });

    it("is published by the generic dispatcher, not a capability lane", () => {
      // A reply is not Role Brain, Company Brain or Strategy work. If it fell
      // into one of those exclusive sets its dispatcher would claim it and the
      // generic lane would never publish it at all.
      expect(genericOutboxEventNames).toContain(
        "provena/reply.classify.requested.v1",
      );
      for (const owned of [
        a2OutboxEventNames,
        a3CompanyBrainOutboxEventNames,
        a4StrategyOutboxEventNames,
      ]) {
        expect(owned).not.toContain("provena/reply.classify.requested.v1");
      }
    });

    it("accepts ownerless unmatched reply scope", () => {
      expect(
        validateOutboxEvent(
          "provena/reply.classify.requested.v1",
          1,
          replyEnvelope({ candidacyId: null, companyId: null, roleId: null }),
        ),
      ).toMatchObject({ ok: true });
    });

    it("requires every recovery generation to name its durable outbox row", () => {
      expect(
        validateOutboxEvent(
          "provena/reply.classify.requested.v1",
          1,
          replyEnvelope({ dispatchGeneration: 3, outboxEventId: null }),
        ),
      ).toMatchObject({ error: { paths: ["outboxEventId"] }, ok: false });
    });

    it("accepts the prior generation outbox as causation", () => {
      expect(
        validateOutboxEvent(
          "provena/reply.classify.requested.v1",
          1,
          replyEnvelope({ causationId: roleId }),
        ),
      ).toMatchObject({ ok: true });
    });

    it("refuses a reply body smuggled onto the envelope", () => {
      // The whole point of an IDs-only handoff. A reply quotes a human, so an
      // event carrying one would put personal data into Inngest's durable step
      // history, where no retention policy of ours reaches it.
      expect(
        validateOutboxEvent(
          "provena/reply.classify.requested.v1",
          1,
          replyEnvelope({
            bodyText: "Thanks, but I am not looking right now.",
          }),
        ).ok,
      ).toBe(false);
    });

    it("refuses an address smuggled onto the envelope", () => {
      expect(
        validateOutboxEvent(
          "provena/reply.classify.requested.v1",
          1,
          replyEnvelope({ replyFrom: "candidate@example.com" }),
        ),
      ).toMatchObject({
        error: { code: "event_payload_contains_personal_data" },
        ok: false,
      });
    });

    it("refuses an unsupported schema version rather than guessing", () => {
      expect(
        validateOutboxEvent(
          "provena/reply.classify.requested.v1",
          2,
          replyEnvelope(),
        ),
      ).toMatchObject({
        error: { code: "unsupported_schema_version" },
        ok: false,
      });
    });
  });

  describe.each([
    [
      "provena/triage-classification.run.requested.v1",
      triageClassificationRunRequestedEventName,
    ],
    [
      "provena/message-draft.generate.requested.v1",
      messageDraftGenerateRequestedEventName,
    ],
    [
      "provena/triage-reply.send.requested.v1",
      triageReplySendRequestedEventName,
    ],
  ] as const)("%s", (name, exported) => {
    const payload = envelope({
      candidacyId: "2b7d9e10-3f4a-4b5c-8d6e-7f8a9b0c1d2e",
      roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
    });

    it("pins the exported name the database, worker and web share", () => {
      expect(exported).toBe(name);
    });

    it("accepts a matched reply's identifiers as interactive generic-lane work", () => {
      expect(validateOutboxEvent(name, 1, payload)).toMatchObject({
        ok: true,
        value: { lane: "interactive" },
      });
      expect(genericOutboxEventNames).toContain(name);
      for (const owned of [
        a2OutboxEventNames,
        a3CompanyBrainOutboxEventNames,
        a4StrategyOutboxEventNames,
        a5SourcingOutboxEventNames,
      ]) {
        expect(owned).not.toContain(name);
      }
    });

    it("accepts a prior outbox intent as causation", () => {
      expect(
        validateOutboxEvent(name, 1, {
          ...payload,
          causationId: payload.recordId,
        }),
      ).toMatchObject({ ok: true });
    });

    it("requires the durable outbox row the event was published from", () => {
      expect(
        validateOutboxEvent(name, 1, { ...payload, outboxEventId: null }),
      ).toMatchObject({
        error: { code: "invalid_event_payload", paths: ["outboxEventId"] },
        ok: false,
      });
    });

    it.each(["companyId", "roleId", "candidacyId"])(
      "refuses a null %s because Triage work is only requested for a matched reply",
      (key) => {
        const result = validateOutboxEvent(name, 1, {
          ...payload,
          [key]: null,
        });
        expect(result).toMatchObject({
          error: { code: "invalid_event_payload", paths: [key] },
          ok: false,
        });
      },
    );

    it("refuses an extra identifier key", () => {
      expect(
        validateOutboxEvent(name, 1, {
          ...payload,
          conversationId: "9c9b77c4-02ed-49a8-8bbf-a8b2ba0e4f59",
        }),
      ).toMatchObject({
        error: { code: "invalid_event_payload" },
        ok: false,
      });
    });

    it.each([
      ["bodyText", "Thanks, happy to chat next week."],
      ["candidateEmail", "synthetic.candidate@example.invalid"],
    ])(
      "refuses %s before the strict parse, without echoing it",
      (key, value) => {
        const result = validateOutboxEvent(name, 1, {
          ...payload,
          [key]: value,
        });
        expect(result).toMatchObject({
          error: {
            code: "event_payload_contains_personal_data",
            paths: [key],
          },
          ok: false,
        });
        expect(JSON.stringify(result)).not.toContain(value);
      },
    );

    it("refuses an unsupported schema version", () => {
      expect(validateOutboxEvent(name, 2, payload)).toMatchObject({
        error: { code: "unsupported_schema_version" },
        ok: false,
      });
    });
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

  /**
   * `private.accept_webhook_event` builds exactly this payload. It shipped
   * against the bare strict base, which has no `providerConnectionId`, so every
   * accepted delivery enqueued an event the dispatcher dead-lettered as a
   * permanent `invalid_event_payload`. Written as the producer's payload rather
   * than as a schema exercise, because the producer and the registration
   * disagreeing is the only way this fails.
   */
  it("accepts the payload the webhook accept command builds", () => {
    const result = validateOutboxEvent(
      "provena/webhook.process.requested.v1",
      1,
      {
        ...envelope({ companyId: null }),
        providerConnectionId: "0c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
      },
    );
    expect(result.ok).toBe(true);
  });

  it("refuses a webhook wake without the connection it routes by", () => {
    const result = validateOutboxEvent(
      "provena/webhook.process.requested.v1",
      1,
      envelope({ companyId: null }),
    );
    expect(result.ok).toBe(false);
  });

  /**
   * No enrollment is matched at accept, so an aggregate identifier in this
   * envelope would be an owner nobody has established.
   */
  it("refuses a webhook wake naming an owner no match has established", () => {
    const result = validateOutboxEvent(
      "provena/webhook.process.requested.v1",
      1,
      {
        ...envelope(),
        providerConnectionId: "0c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
      },
    );
    expect(result.ok).toBe(false);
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
