import { LinkedInControlInventoryIncompleteError } from "../src/linkedin-controls.ts";
import { describe, expect, it, vi } from "vitest";

import type { CompanySuppressionRecord } from "@provena/domain";

import {
  addManualCompanySuppression,
  applyTriggeredCompanySuppression,
  checkCompanySuppressionAtSend,
  checkCompanySuppressionAtSurface,
  revokeCompanySuppression,
  type ApplyCompanySuppressionCommand,
  type ApplyCompanySuppressionPortResult,
  type CompanySuppressionPort,
  type CompanySuppressionSubject,
  type RecordedCompanySuppression,
  type RevokeCompanySuppressionPortResult,
} from "../src/index.js";

/** Synthetic throughout: `example.com` is reserved and the slugs are invented. */
const companyA = "11111111-1111-4111-8111-111111111111";
const companyB = "22222222-2222-4222-8222-222222222222";
const memberId = "33333333-3333-4333-8333-333333333333";
const personId = "44444444-4444-4444-8444-444444444444";
const candidacyId = "55555555-5555-4555-8555-555555555555";
const sourcingRunId = "66666666-6666-4666-8666-666666666666";
const replyId = "77777777-7777-4777-8777-777777777777";
const deliveryEventId = "88888888-8888-4888-8888-888888888888";
const providerConnectionId = "99999999-9999-4999-8999-999999999999";
const suppressionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const recorded: RecordedCompanySuppression = Object.freeze({
  companyId: companyA,
  identifierKinds: Object.freeze(["email" as const]),
  queuedProviderStopCount: 1,
  stoppedSequenceMemberCount: 1,
  suppressionId,
});

function subject(
  overrides: Partial<CompanySuppressionSubject> = {},
): CompanySuppressionSubject {
  return Object.freeze({
    companyId: companyA,
    emails: Object.freeze(["chris@example.com"]),
    linkedInUrls: Object.freeze([]),
    personId: null,
    ...overrides,
  });
}

function suppressionRecord(
  overrides: Partial<CompanySuppressionRecord> = {},
): CompanySuppressionRecord {
  return Object.freeze({
    companyId: companyA,
    identifiers: Object.freeze([
      Object.freeze({
        kind: "email" as const,
        normalizedValue: "chris@example.com",
      }),
    ]),
    isActive: true,
    personId: null,
    suppressionId,
    ...overrides,
  });
}

function readPort(
  find: CompanySuppressionPort["findActiveCompanySuppressions"],
): Pick<CompanySuppressionPort, "findActiveCompanySuppressions"> {
  return { findActiveCompanySuppressions: find };
}

function writePort(result: ApplyCompanySuppressionPortResult) {
  const applyCompanySuppression = vi.fn(async () => result);
  return { applyCompanySuppression };
}

describe("the suppression check fails closed", () => {
  it("blocks when the list cannot be read", async () => {
    const result = await checkCompanySuppressionAtSend(
      readPort(() => {
        throw new Error("connection reset");
      }),
      { candidacyId, subject: subject() },
    );

    expect(result).toEqual({
      decision: {
        matchedIdentifierKind: null,
        matchedSuppressionId: null,
        outcome: "blocked",
        reason: "check_unavailable",
      },
      phase: "send",
    });
  });

  it("blocks when the read rejects rather than throwing", async () => {
    const result = await checkCompanySuppressionAtSurface(
      readPort(() => Promise.reject(new Error("statement timeout"))),
      { sourcingRunId, subject: subject() },
    );

    expect(result.decision.outcome).toBe("blocked");
    expect(result.decision.reason).toBe("check_unavailable");
  });

  it("blocks when the adapter returns something that is not a list of rows", async () => {
    for (const malformed of [
      null,
      undefined,
      "rows",
      [null],
      [{}],
      [{ ...suppressionRecord(), identifiers: "chris@example.com" }],
      [{ ...suppressionRecord(), isActive: "yes" }],
      [{ ...suppressionRecord(), suppressionId: "" }],
      [{ ...suppressionRecord(), identifiers: [{ kind: "phone" }] }],
    ]) {
      const result = await checkCompanySuppressionAtSend(
        readPort(async () => malformed as never),
        { candidacyId, subject: subject() },
      );

      expect(result.decision.outcome, JSON.stringify(malformed)).toBe(
        "blocked",
      );
      expect(result.decision.reason).toBe("check_unavailable");
    }
  });

  it("blocks when the adapter answers with another Company's rows", async () => {
    const result = await checkCompanySuppressionAtSend(
      readPort(async () => [suppressionRecord({ companyId: companyB })]),
      { candidacyId, subject: subject() },
    );

    expect(result.decision.outcome).toBe("blocked");
    expect(result.decision.reason).toBe("check_unavailable");
  });

  it("blocks an identifier it cannot normalize, without reading the list", async () => {
    const find = vi.fn(async () => []);
    const result = await checkCompanySuppressionAtSend(readPort(find), {
      candidacyId,
      subject: subject({ linkedInUrls: ["not-a-profile"] }),
    });

    expect(result.decision).toEqual({
      matchedIdentifierKind: null,
      matchedSuppressionId: null,
      outcome: "blocked",
      reason: "identifier_unreadable",
    });
    expect(find).not.toHaveBeenCalled();
  });

  it("blocks a subject nothing identifies", async () => {
    const result = await checkCompanySuppressionAtSend(
      readPort(async () => []),
      { candidacyId, subject: subject({ emails: [] }) },
    );

    expect(result.decision.reason).toBe("subject_unresolved");
    expect(result.decision.outcome).toBe("blocked");
  });

  it("blocks when the Company is not named", async () => {
    const result = await checkCompanySuppressionAtSurface(
      readPort(async () => []),
      { sourcingRunId, subject: subject({ companyId: "  " }) },
    );

    expect(result.decision.reason).toBe("subject_unresolved");
  });

  it("blocks a send check that does not name the candidacy it is about to send to", async () => {
    const find = vi.fn(async () => []);
    const result = await checkCompanySuppressionAtSend(readPort(find), {
      candidacyId: "",
      subject: subject(),
    });

    expect(result.decision.reason).toBe("subject_unresolved");
    expect(find).not.toHaveBeenCalled();
  });

  it("blocks a malformed subject instead of throwing out of the check", async () => {
    const find = vi.fn(async () => []);

    for (const malformed of [
      { ...subject(), emails: null },
      { ...subject(), linkedInUrls: "linkedin.com/in/x" },
      null,
      undefined,
    ]) {
      const result = await checkCompanySuppressionAtSend(readPort(find), {
        candidacyId,
        subject: malformed as never,
      });

      expect(result.decision.outcome, JSON.stringify(malformed)).toBe(
        "blocked",
      );
      expect(result.decision.reason).toBe("subject_unresolved");
    }
    expect(find).not.toHaveBeenCalled();
  });

  it("blocks rather than throwing when the adapter itself is missing", async () => {
    const result = await checkCompanySuppressionAtSurface({} as never, {
      sourcingRunId,
      subject: subject(),
    });

    expect(result.decision.outcome).toBe("blocked");
    expect(result.decision.reason).toBe("check_unavailable");
  });

  it("blocks a check whose own descriptor is missing", async () => {
    const send = await checkCompanySuppressionAtSend(
      readPort(async () => []),
      undefined as never,
    );
    const surface = await checkCompanySuppressionAtSurface(
      readPort(async () => []),
      undefined as never,
    );

    expect(send.decision.reason).toBe("subject_unresolved");
    expect(surface.decision.reason).toBe("subject_unresolved");
  });

  it("blocks a surface check that does not name its sourcing run", async () => {
    const result = await checkCompanySuppressionAtSurface(
      readPort(async () => []),
      { sourcingRunId: "  ", subject: subject() },
    );

    expect(result.decision.reason).toBe("subject_unresolved");
  });
});

describe("the suppression check honors the list", () => {
  it("allows a person the Company has not suppressed", async () => {
    const result = await checkCompanySuppressionAtSurface(
      readPort(async () => []),
      { sourcingRunId, subject: subject() },
    );

    expect(result).toEqual({
      decision: {
        matchedIdentifierKind: null,
        matchedSuppressionId: null,
        outcome: "allowed",
        reason: "no_active_suppression",
      },
      phase: "surface",
    });
  });

  it("normalizes before comparing, so a typed variant still matches", async () => {
    const result = await checkCompanySuppressionAtSend(
      readPort(async () => [suppressionRecord()]),
      {
        candidacyId,
        subject: subject({ emails: [" Chris+Warp@Example.COM "] }),
      },
    );

    expect(result.decision).toMatchObject({
      matchedIdentifierKind: "email",
      matchedSuppressionId: suppressionId,
      outcome: "blocked",
      reason: "identifier_match",
    });
  });

  it("passes only the normalized keys to the adapter, never the typed value", async () => {
    const find = vi.fn(async () => []);
    await checkCompanySuppressionAtSend(readPort(find), {
      candidacyId,
      subject: subject({
        emails: [" Chris+Warp@Example.COM "],
        linkedInUrls: ["https://WWW.linkedin.com/in/Chris-Delgado/?trk=x"],
        personId,
      }),
    });

    expect(find).toHaveBeenCalledWith({
      companyId: companyA,
      identifiers: [
        { kind: "email", normalizedValue: "chris@example.com" },
        {
          kind: "linkedin_url",
          normalizedValue: "linkedin.com/in/chris-delgado",
        },
      ],
      personId,
    });
    expect(JSON.stringify(find.mock.calls)).not.toContain("Chris+Warp");
  });

  it("carries no identifier value in the decision it hands back", async () => {
    const result = await checkCompanySuppressionAtSend(
      readPort(async () => [suppressionRecord()]),
      { candidacyId, subject: subject() },
    );

    expect(JSON.stringify(result)).not.toContain("chris@example.com");
    expect(JSON.stringify(result)).not.toContain("example.com");
  });

  it("keeps the two checks independent: each re-reads the list", async () => {
    const find = vi
      .fn<CompanySuppressionPort["findActiveCompanySuppressions"]>()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([suppressionRecord()]);
    const port = readPort(find);

    const surfaced = await checkCompanySuppressionAtSurface(port, {
      sourcingRunId,
      subject: subject(),
    });
    const sent = await checkCompanySuppressionAtSend(port, {
      candidacyId,
      subject: subject(),
    });

    expect(surfaced.decision.outcome).toBe("allowed");
    expect(sent.decision.outcome).toBe("blocked");
    expect(find).toHaveBeenCalledTimes(2);
  });
});

describe("addManualCompanySuppression", () => {
  const context = {
    companyId: companyA,
    correlationId: null,
    memberId,
    occurredAt: null,
  } as const;
  const intent = {
    displayName: "Chris Delgado",
    email: "Chris.Delgado+warp@Example.com",
    linkedInUrl: null,
    reasonNote: "Client request",
  } as const;

  it("issues one manual command with the normalized identifiers", async () => {
    const port = writePort({ outcome: "created", suppression: recorded });

    const result = await addManualCompanySuppression(port, context, intent);

    expect(result).toEqual({
      ok: true,
      outcome: "created",
      suppression: recorded,
    });
    expect(port.applyCompanySuppression).toHaveBeenCalledWith({
      actor: { kind: "member", memberId },
      companyId: companyA,
      correlationId: null,
      displayName: "Chris Delgado",
      identifiers: [
        {
          kind: "email",
          normalizedValue: "chris.delgado@example.com",
          rawValue: "Chris.Delgado+warp@Example.com",
        },
      ],
      occurredAt: null,
      personId: null,
      reason: "manual",
      reasonNote: "Client request",
      sourceId: null,
      sourceType: "manual_add",
    } satisfies ApplyCompanySuppressionCommand);
  });

  it("reports a repeat add as an outcome, not an error", async () => {
    const port = writePort({
      outcome: "already_suppressed",
      suppression: recorded,
    });

    const result = await addManualCompanySuppression(port, context, intent);

    expect(result).toEqual({
      ok: true,
      outcome: "already_suppressed",
      suppression: recorded,
    });
  });

  it("reports a re-add after revocation as a reactivation", async () => {
    const port = writePort({ outcome: "reactivated", suppression: recorded });

    expect(await addManualCompanySuppression(port, context, intent)).toEqual({
      ok: true,
      outcome: "reactivated",
      suppression: recorded,
    });
  });

  it("refuses an entry with neither identifier before touching the database", async () => {
    const port = writePort({ outcome: "created", suppression: recorded });

    const result = await addManualCompanySuppression(port, context, {
      ...intent,
      email: "  ",
      linkedInUrl: "",
    });

    expect(result).toEqual({
      error: { code: "suppression_identifier_required", kind: "validation" },
      ok: false,
    });
    expect(port.applyCompanySuppression).not.toHaveBeenCalled();
  });

  it("refuses a malformed LinkedIn URL rather than storing a partial entry", async () => {
    const port = writePort({ outcome: "created", suppression: recorded });

    const result = await addManualCompanySuppression(port, context, {
      ...intent,
      linkedInUrl: "linkedin.com/company/warp",
    });

    expect(result).toEqual({
      error: {
        code: "invalid_suppression_linkedin_url",
        kind: "validation",
      },
      ok: false,
    });
    expect(port.applyCompanySuppression).not.toHaveBeenCalled();
  });

  it("preserves a rolled-back LinkedIn control inventory refusal", async () => {
    const error = new LinkedInControlInventoryIncompleteError();
    const applyCompanySuppression = vi.fn().mockRejectedValue(error);
    await expect(
      addManualCompanySuppression({ applyCompanySuppression }, context, intent),
    ).rejects.toBe(error);
    expect(applyCompanySuppression).toHaveBeenCalledOnce();
  });

  it("never reports success when the write is unavailable", async () => {
    const result = await addManualCompanySuppression(
      {
        applyCompanySuppression: () => {
          throw new Error("connection reset");
        },
      },
      context,
      intent,
    );

    expect(result).toEqual({
      error: {
        code: "company_suppression_unavailable",
        kind: "unavailable",
      },
      ok: false,
    });
  });

  it("maps the refusals the write can report", async () => {
    expect(
      await addManualCompanySuppression(
        writePort({ outcome: "actor_forbidden" }),
        context,
        intent,
      ),
    ).toEqual({
      error: { code: "company_suppression_forbidden", kind: "forbidden" },
      ok: false,
    });
    expect(
      await addManualCompanySuppression(
        writePort({ outcome: "company_not_found" }),
        context,
        intent,
      ),
    ).toEqual({
      error: { code: "company_not_found", kind: "not_found" },
      ok: false,
    });
  });
});

describe("applyTriggeredCompanySuppression", () => {
  const base = {
    companyId: companyA,
    correlationId: null,
    displayName: "Chris Delgado",
    email: "chris@example.com",
    linkedInUrl: null,
    occurredAt: null,
    personId,
    reasonNote: null,
  } as const;

  it("suppresses company-wide from a provider complaint", async () => {
    const port = writePort({ outcome: "created", suppression: recorded });

    const result = await applyTriggeredCompanySuppression(port, {
      ...base,
      deliveryEventId,
      kind: "complaint",
      providerConnectionId,
    });

    expect(result).toMatchObject({ ok: true, outcome: "created" });
    expect(port.applyCompanySuppression).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: { kind: "provider", providerConnectionId },
        companyId: companyA,
        personId,
        reason: "complaint",
        sourceId: deliveryEventId,
        sourceType: "provider_event",
      }),
    );
  });

  it("suppresses company-wide from a CPL-confirmed Not Interested", async () => {
    const port = writePort({ outcome: "created", suppression: recorded });

    await applyTriggeredCompanySuppression(port, {
      ...base,
      confirmedByMemberId: memberId,
      kind: "not_interested",
      replyId,
    });

    expect(port.applyCompanySuppression).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: { kind: "member", memberId },
        reason: "not_interested",
        sourceId: replyId,
        sourceType: "triage_not_interested",
      }),
    );
  });

  it("refuses a Not Interested that names no confirming Member", async () => {
    const port = writePort({ outcome: "created", suppression: recorded });

    const result = await applyTriggeredCompanySuppression(port, {
      ...base,
      confirmedByMemberId: "",
      kind: "not_interested",
      replyId,
    });

    expect(result).toEqual({
      error: {
        code: "suppression_trigger_actor_invalid",
        kind: "validation",
      },
      ok: false,
    });
    expect(port.applyCompanySuppression).not.toHaveBeenCalled();
  });

  it("refuses a complaint that names no provider connection", async () => {
    const port = writePort({ outcome: "created", suppression: recorded });

    const result = await applyTriggeredCompanySuppression(port, {
      ...base,
      deliveryEventId,
      kind: "complaint",
      providerConnectionId: "   ",
    });

    expect(result).toMatchObject({ ok: false });
    expect(port.applyCompanySuppression).not.toHaveBeenCalled();
  });

  it("accepts a known Person carrying no identifier", async () => {
    const port = writePort({ outcome: "created", suppression: recorded });

    const result = await applyTriggeredCompanySuppression(port, {
      ...base,
      deliveryEventId,
      email: null,
      kind: "complaint",
      providerConnectionId,
    });

    expect(result).toMatchObject({ ok: true });
    expect(port.applyCompanySuppression).toHaveBeenCalledWith(
      expect.objectContaining({ identifiers: [], personId }),
    );
  });

  it("refuses a trigger that identifies nobody at all", async () => {
    const port = writePort({ outcome: "created", suppression: recorded });

    const result = await applyTriggeredCompanySuppression(port, {
      ...base,
      deliveryEventId,
      email: null,
      kind: "complaint",
      personId: null,
      providerConnectionId,
    });

    expect(result).toEqual({
      error: { code: "suppression_subject_required", kind: "validation" },
      ok: false,
    });
    expect(port.applyCompanySuppression).not.toHaveBeenCalled();
  });

  it("reports the cascade the write performed", async () => {
    const port = writePort({
      outcome: "created",
      suppression: {
        ...recorded,
        queuedProviderStopCount: 2,
        stoppedSequenceMemberCount: 3,
      },
    });

    const result = await applyTriggeredCompanySuppression(port, {
      ...base,
      deliveryEventId,
      kind: "complaint",
      providerConnectionId,
    });

    expect(result.ok && result.suppression).toMatchObject({
      queuedProviderStopCount: 2,
      stoppedSequenceMemberCount: 3,
    });
  });

  it("preserves a rolled-back control refusal from the reply-driven cascade", async () => {
    const error = new LinkedInControlInventoryIncompleteError();
    const applyCompanySuppression = vi.fn().mockRejectedValue(error);
    await expect(
      applyTriggeredCompanySuppression(
        { applyCompanySuppression },
        {
          ...base,
          kind: "not_interested",
          confirmedByMemberId: memberId,
          replyId,
        },
      ),
    ).rejects.toBe(error);
    expect(applyCompanySuppression).toHaveBeenCalledOnce();
  });

  it("never reports success when the write is unavailable", async () => {
    const result = await applyTriggeredCompanySuppression(
      {
        applyCompanySuppression: () => Promise.reject(new Error("down")),
      },
      { ...base, deliveryEventId, kind: "complaint", providerConnectionId },
    );

    expect(result).toEqual({
      error: {
        code: "company_suppression_unavailable",
        kind: "unavailable",
      },
      ok: false,
    });
  });
});

describe("revokeCompanySuppression", () => {
  function revokePort(result: RevokeCompanySuppressionPortResult) {
    return { revokeCompanySuppression: vi.fn(async () => result) };
  }

  const command = {
    companyId: companyA,
    correlationId: null,
    occurredAt: null,
    reasonNote: "Added in error",
    revokedByMemberId: memberId,
    suppressionId,
  } as const;

  it("requires the Member the paired constraint records", async () => {
    const port = revokePort({ outcome: "revoked" });

    const result = await revokeCompanySuppression(port, {
      ...command,
      revokedByMemberId: null,
    });

    expect(result).toEqual({
      error: {
        code: "suppression_revocation_member_required",
        kind: "validation",
      },
      ok: false,
    });
    expect(port.revokeCompanySuppression).not.toHaveBeenCalled();
  });

  it("requires a note", async () => {
    const port = revokePort({ outcome: "revoked" });

    expect(
      await revokeCompanySuppression(port, { ...command, reasonNote: "  " }),
    ).toEqual({
      error: { code: "suppression_note_required", kind: "validation" },
      ok: false,
    });
    expect(port.revokeCompanySuppression).not.toHaveBeenCalled();
  });

  it("revokes with the normalized Member and note", async () => {
    const port = revokePort({ outcome: "revoked" });

    expect(await revokeCompanySuppression(port, command)).toEqual({
      ok: true,
      outcome: "revoked",
    });
    expect(port.revokeCompanySuppression).toHaveBeenCalledWith({
      companyId: companyA,
      correlationId: null,
      occurredAt: null,
      reasonNote: "Added in error",
      revokedByMemberId: memberId,
      suppressionId,
    });
  });

  it("treats a repeat revocation as settled, not failed", async () => {
    expect(
      await revokeCompanySuppression(
        revokePort({ outcome: "already_revoked" }),
        command,
      ),
    ).toEqual({ ok: true, outcome: "already_revoked" });
  });

  it("maps the refusals the write can report", async () => {
    expect(
      await revokeCompanySuppression(
        revokePort({ outcome: "not_found" }),
        command,
      ),
    ).toEqual({
      error: { code: "suppression_not_found", kind: "not_found" },
      ok: false,
    });
    expect(
      await revokeCompanySuppression(
        revokePort({ outcome: "actor_forbidden" }),
        command,
      ),
    ).toEqual({
      error: { code: "company_suppression_forbidden", kind: "forbidden" },
      ok: false,
    });
  });

  it("never reports success when the write is unavailable", async () => {
    expect(
      await revokeCompanySuppression(
        {
          revokeCompanySuppression: () => {
            throw new Error("down");
          },
        },
        command,
      ),
    ).toEqual({
      error: {
        code: "company_suppression_unavailable",
        kind: "unavailable",
      },
      ok: false,
    });
  });
});

describe("the check and the write share one company scope", () => {
  it("does not let a suppression written for one Company block another", async () => {
    const list = new Map<string, CompanySuppressionRecord[]>([
      [companyA, [suppressionRecord()]],
      [companyB, []],
    ]);
    const port = readPort(async (query) => list.get(query.companyId) ?? []);

    const atA = await checkCompanySuppressionAtSend(port, {
      candidacyId,
      subject: subject(),
    });
    const atB = await checkCompanySuppressionAtSend(port, {
      candidacyId,
      subject: subject({ companyId: companyB }),
    });

    expect(atA.decision.outcome).toBe("blocked");
    expect(atB.decision.outcome).toBe("allowed");
  });
});
