import { describe, expect, it, vi } from "vitest";

import {
  deadLetterMarketTrackingRequest,
  findMarketCompanyByIdentifier,
  loadMarketCompanyIdentifierConflicts,
  loadMarketTrackingRequest,
  marketTrackingResultCodeOf,
  requestMarketCompanyPeerTracking,
  requestMarketCompanyTracking,
  resolveMarketCompanyIdentifierConflict,
  runMarketTrackingRequestStep,
  untrackMarketCompany,
  type ClaimMarketTrackingRequestPortResult,
  type MarketCompanyTrackingWebPort,
  type MarketCompanyTrackingWorkerPort,
  type MarketTrackingRequestStepDependencies,
  type SourcingChatExaAdmissionResult,
  type SourcingCompanyLookupCompany,
  type SourcingCompanyLookupOutcome,
  type SourcingCompanyLookupPort,
} from "../../src/index.ts";

type Doors = MarketCompanyTrackingWorkerPort;

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const jobRunId = id(1);
const claimToken = id(2);
const correlationId = id(3);
const requestId = id(4);
const companyId = id(5);
const actor = { actorAuthUserId: id(11), actorMemberId: id(10) };

// Text that must never reach a step result.
const canaryName = "Canary Payments Quartz";
const canaryDomain = "canaryquartz.example";
const canaryExaId = "exa-canary-quartz";

const entity = (
  overrides: Partial<SourcingCompanyLookupCompany> = {},
): SourcingCompanyLookupCompany => ({
  description: null,
  foundedYear: null,
  fundingTotalUsd: null,
  headcount: null,
  headquarters: null,
  latestRound: null,
  name: canaryName,
  providerCompanyId: canaryExaId,
  website: `https://${canaryDomain}/about`,
  ...overrides,
});

const accepted = (
  rows: readonly SourcingCompanyLookupCompany[],
  costMicroUsd: number | null = 6_500,
): SourcingCompanyLookupOutcome => ({
  dispatched: true,
  metadata: { costMicroUsd, requestId: null, retryAfterMs: null },
  outcome: "accepted",
  value: rows,
});

const failedOutcome = (
  errorCode: Extract<
    SourcingCompanyLookupOutcome,
    { outcome: "failed" }
  >["errorCode"],
  overrides: Partial<{
    dispatched: boolean;
    retryable: boolean;
    retryAfterMs: number | null;
  }> = {},
): SourcingCompanyLookupOutcome => ({
  dispatched: overrides.dispatched ?? true,
  errorCode,
  metadata: {
    costMicroUsd: null,
    requestId: null,
    retryAfterMs: overrides.retryAfterMs ?? null,
  },
  outcome: "failed",
  retryable: overrides.retryable ?? false,
});

const claimed = (
  overrides: Partial<
    Extract<ClaimMarketTrackingRequestPortResult, { outcome: "claimed" }>
  > = {},
): ClaimMarketTrackingRequestPortResult => ({
  claimToken,
  domain: canaryDomain,
  entryReason: "member",
  finalAttempt: false,
  leaseExpiresAt: "2026-11-29T12:11:00.000Z",
  name: canaryName,
  outcome: "claimed",
  queryText: `${canaryName} ${canaryDomain}`,
  requestId,
  ...overrides,
});

type Setup = Readonly<{
  admissions?: readonly SourcingChatExaAdmissionResult[];
  available?: boolean;
  begin?: Awaited<ReturnType<Doors["beginMarketTrackingLookup"]>>;
  claim?: ClaimMarketTrackingRequestPortResult;
  fail?: Awaited<ReturnType<Doors["failMarketTrackingRequest"]>>["outcome"];
  lookups?: readonly SourcingCompanyLookupOutcome[];
  record?: Awaited<ReturnType<Doors["recordMarketTrackingLookup"]>>;
}>;

function setup(options: Setup = {}) {
  let lookupCalls = 0;
  const lookup = vi.fn<SourcingCompanyLookupPort["lookup"]>(async () => {
    const scripted = options.lookups?.[lookupCalls];
    lookupCalls += 1;
    return scripted ?? accepted([entity()]);
  });
  let admitCalls = 0;
  let clock = Date.parse("2026-11-29T12:00:00.000Z");
  const doors = {
    beginMarketTrackingLookup: vi.fn<Doors["beginMarketTrackingLookup"]>(
      async () => options.begin ?? { outcome: "admitted", requestId },
    ),
    claimMarketTrackingRequest: vi.fn<Doors["claimMarketTrackingRequest"]>(
      async () => options.claim ?? claimed(),
    ),
    deadLetterMarketTrackingRequest: vi.fn<
      Doors["deadLetterMarketTrackingRequest"]
    >(async () => ({ outcome: "dead_lettered" as const })),
    failMarketTrackingRequest: vi.fn<Doors["failMarketTrackingRequest"]>(
      async (command) => ({
        outcome: options.fail ?? (command.release ? "released" : "ended"),
      }),
    ),
    findMarketCompanyByIdentifier: vi.fn<
      Doors["findMarketCompanyByIdentifier"]
    >(async () => ({ outcome: "not_found" as const })),
    recordMarketTrackingLookup: vi.fn<Doors["recordMarketTrackingLookup"]>(
      async (command) =>
        options.record ?? {
          marketCompanyId:
            command.record.outcome === "resolved" ? companyId : null,
          outcome: "recorded",
          requestStatus: "tracked",
        },
    ),
    requestMarketCompanyPeerTracking: vi.fn<
      Doors["requestMarketCompanyPeerTracking"]
    >(async () => ({ outcome: "limit_reached" as const })),
  } satisfies Doors;
  const admission = {
    admitExaCompanyLookup: vi.fn(
      async (): Promise<SourcingChatExaAdmissionResult> => {
        const result = options.admissions?.[admitCalls] ?? {
          admissionId: id(300 + admitCalls),
          outcome: "admitted" as const,
        };
        admitCalls += 1;
        return result;
      },
    ),
    recordExaCompanyLookupCooldown: vi.fn(async () => undefined),
  };
  const sleep = vi.fn(async (milliseconds: number) => {
    clock += milliseconds;
  });
  const dependencies: MarketTrackingRequestStepDependencies = {
    admission,
    available: options.available ?? true,
    doors,
    lookup: { lookup, provider: "exa" },
    now: () => new Date(clock),
    sleep,
  };
  return { admission, dependencies, doors, lookup, sleep };
}

const runStep = (
  dependencies: MarketTrackingRequestStepDependencies,
  finalRound = false,
) =>
  runMarketTrackingRequestStep(dependencies, {
    correlationId,
    finalRound,
    jobRunId,
  });

const recordedCommand = (doors: ReturnType<typeof setup>["doors"]) =>
  doors.recordMarketTrackingLookup.mock.calls[0]![0];

describe("requestMarketCompanyTracking", () => {
  const port = () =>
    ({
      requestMarketCompanyTracking: vi.fn<
        MarketCompanyTrackingWebPort["requestMarketCompanyTracking"]
      >(async () => ({
        marketCompanyId: null,
        outcome: "queued" as const,
        requestId,
        requestStatus: "pending" as const,
        wasReplayed: false,
      })),
    }) satisfies Pick<
      MarketCompanyTrackingWebPort,
      "requestMarketCompanyTracking"
    >;

  it("trims the name and reduces the domain to its exact host before the door sees them", async () => {
    const web = port();
    await requestMarketCompanyTracking(web, actor, {
      correlationId,
      domain: "https://www.Acme.com/careers",
      idempotencyKey: id(20),
      name: "  Acme Labs  ",
    });
    expect(web.requestMarketCompanyTracking).toHaveBeenCalledWith(actor, {
      correlationId,
      domain: "acme.com",
      idempotencyKey: id(20),
      name: "Acme Labs",
    });
  });

  it("takes a name alone, a domain alone, and an empty field as none", async () => {
    const web = port();
    await requestMarketCompanyTracking(web, actor, {
      correlationId,
      domain: "  ",
      idempotencyKey: id(20),
      name: "Acme Labs",
    });
    await requestMarketCompanyTracking(web, actor, {
      correlationId,
      domain: "eu.acme.com",
      idempotencyKey: id(21),
      name: "   ",
    });
    expect(
      vi.mocked(web.requestMarketCompanyTracking).mock.calls[0]![1],
    ).toMatchObject({
      domain: null,
      name: "Acme Labs",
    });
    expect(
      vi.mocked(web.requestMarketCompanyTracking).mock.calls[1]![1],
    ).toMatchObject({
      domain: "eu.acme.com",
      name: null,
    });
  });

  it("answers invalid_request, without calling the door, for what the door would refuse", async () => {
    const web = port();
    const base = {
      correlationId,
      domain: null,
      idempotencyKey: id(20),
      name: "Acme Labs",
    };
    for (const command of [
      { ...base, domain: "bit.ly" },
      { ...base, domain: "not a host" },
      { ...base, name: "x".repeat(301) },
      { ...base, name: null },
      { ...base, name: "  " },
      { ...base, idempotencyKey: "not-a-uuid" },
      { ...base, correlationId: "" },
    ]) {
      expect(await requestMarketCompanyTracking(web, actor, command)).toEqual({
        outcome: "invalid_request",
      });
    }
    expect(
      await requestMarketCompanyTracking(
        web,
        { actorAuthUserId: "x", actorMemberId: id(10) },
        base,
      ),
    ).toEqual({ outcome: "invalid_request" });
    expect(web.requestMarketCompanyTracking).not.toHaveBeenCalled();
  });
});

describe("requestMarketCompanyPeerTracking", () => {
  const port = () =>
    ({
      requestMarketCompanyPeerTracking: vi.fn<
        MarketCompanyTrackingWorkerPort["requestMarketCompanyPeerTracking"]
      >(async () => ({
        marketCompanyId: null,
        outcome: "queued" as const,
        requestId,
        wasReplayed: false,
      })),
    }) satisfies Pick<
      MarketCompanyTrackingWorkerPort,
      "requestMarketCompanyPeerTracking"
    >;
  const base = {
    correlationId,
    crustCompanyId: "3630001",
    domain: "Acme.com",
    idempotencyKey: "role-study:1:3630001",
    name: " Acme Labs ",
  };

  it("normalises the company text and keeps a valid Crustdata id", async () => {
    const worker = port();
    await requestMarketCompanyPeerTracking(worker, base);
    expect(worker.requestMarketCompanyPeerTracking).toHaveBeenCalledWith({
      correlationId,
      crustCompanyId: "3630001",
      domain: "acme.com",
      idempotencyKey: "role-study:1:3630001",
      name: "Acme Labs",
    });
  });

  it("takes no domain and no Crustdata id", async () => {
    const worker = port();
    await requestMarketCompanyPeerTracking(worker, {
      ...base,
      crustCompanyId: null,
      domain: null,
    });
    expect(
      vi.mocked(worker.requestMarketCompanyPeerTracking).mock.calls[0]![0],
    ).toMatchObject({
      crustCompanyId: null,
      domain: null,
    });
  });

  it("refuses what the door would refuse", async () => {
    const worker = port();
    for (const command of [
      { ...base, name: " " },
      { ...base, domain: "bit.ly" },
      { ...base, crustCompanyId: "0123" },
      { ...base, crustCompanyId: "12a" },
      { ...base, idempotencyKey: "" },
      { ...base, idempotencyKey: "k".repeat(196) },
      { ...base, correlationId: "nope" },
    ]) {
      expect(await requestMarketCompanyPeerTracking(worker, command)).toEqual({
        outcome: "invalid_request",
      });
    }
    await requestMarketCompanyPeerTracking(worker, {
      ...base,
      idempotencyKey: "k".repeat(195),
    });
    expect(worker.requestMarketCompanyPeerTracking).toHaveBeenCalledTimes(1);
  });
});

describe("the Member's other commands", () => {
  it("validates before it passes a stop through", async () => {
    const port = {
      untrackMarketCompany: vi.fn(async () => ({
        lockVersion: 4,
        outcome: "untracked" as const,
        wasReplayed: false,
      })),
    };
    const command = {
      correlationId,
      expectedLockVersion: 3,
      idempotencyKey: id(30),
      marketCompanyId: companyId,
    };
    expect(await untrackMarketCompany(port, actor, command)).toMatchObject({
      outcome: "untracked",
    });
    for (const invalid of [
      { ...command, expectedLockVersion: -1 },
      { ...command, expectedLockVersion: 1.5 },
      { ...command, marketCompanyId: "x" },
      { ...command, idempotencyKey: "" },
    ]) {
      expect(await untrackMarketCompany(port, actor, invalid)).toEqual({
        outcome: "invalid_request",
      });
    }
    expect(port.untrackMarketCompany).toHaveBeenCalledTimes(1);
  });

  it("validates before it reads a request or the conflicts", async () => {
    const port = {
      loadMarketCompanyIdentifierConflicts: vi.fn(async () => ({
        conflicts: [],
        outcome: "loaded" as const,
        truncated: false,
      })),
      loadMarketTrackingRequest: vi.fn(async () => ({
        outcome: "not_found" as const,
      })),
    };
    expect(await loadMarketTrackingRequest(port, actor, "nope")).toEqual({
      outcome: "invalid_request",
    });
    expect(await loadMarketTrackingRequest(port, actor, requestId)).toEqual({
      outcome: "not_found",
    });
    expect(
      await loadMarketCompanyIdentifierConflicts(port, {
        actorAuthUserId: "",
        actorMemberId: id(10),
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(await loadMarketCompanyIdentifierConflicts(port, actor)).toEqual({
      conflicts: [],
      outcome: "loaded",
      truncated: false,
    });
    expect(port.loadMarketTrackingRequest).toHaveBeenCalledTimes(1);
  });

  it("refuses a resolution that is not one of the two", async () => {
    const port = {
      resolveMarketCompanyIdentifierConflict: vi.fn(async () => ({
        lockVersion: 1,
        outcome: "resolved" as const,
      })),
    };
    const command = {
      conflictId: id(40),
      correlationId,
      expectedLockVersion: 0,
      resolution: "kept_holder" as const,
    };
    expect(
      await resolveMarketCompanyIdentifierConflict(port, actor, command),
    ).toMatchObject({ outcome: "resolved" });
    expect(
      await resolveMarketCompanyIdentifierConflict(port, actor, {
        ...command,
        resolution: "merged" as never,
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(
      await resolveMarketCompanyIdentifierConflict(port, actor, {
        ...command,
        expectedLockVersion: -1,
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(port.resolveMarketCompanyIdentifierConflict).toHaveBeenCalledTimes(
      1,
    );
  });
});

describe("findMarketCompanyByIdentifier", () => {
  it("asks for an identifier kind and a value, and never for a name", async () => {
    const port = {
      findMarketCompanyByIdentifier: vi.fn(async () => ({
        exaCompanyId: canaryExaId,
        marketCompanyId: companyId,
        outcome: "found" as const,
        trackingStatus: "tracked" as const,
      })),
    };
    expect(
      await findMarketCompanyByIdentifier(port, "domain", "acme.com"),
    ).toMatchObject({ outcome: "found" });
    expect(
      await findMarketCompanyByIdentifier(port, "name" as never, "Acme"),
    ).toEqual({ outcome: "invalid_request" });
    expect(await findMarketCompanyByIdentifier(port, "crust_id", " ")).toEqual({
      outcome: "invalid_request",
    });
    expect(port.findMarketCompanyByIdentifier).toHaveBeenCalledTimes(1);
  });
});

describe("runMarketTrackingRequestStep", () => {
  it("asks the gate, then begin, then Exa once, and records a resolved company", async () => {
    const { admission, dependencies, doors, lookup } = setup();
    const result = await runStep(dependencies);
    expect(admission.admitExaCompanyLookup).toHaveBeenCalledTimes(1);
    expect(doors.beginMarketTrackingLookup).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      skipReason: null,
    });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.mock.calls[0]![0]).toEqual({
      numResults: 5,
      query: `${canaryName} ${canaryDomain}`,
    });
    expect(lookup.mock.calls[0]![1].correlationId).toBe(correlationId);
    expect(doors.recordMarketTrackingLookup).toHaveBeenCalledTimes(1);
    expect(recordedCommand(doors)).toEqual({
      claimToken,
      finalRound: false,
      jobRunId,
      record: {
        costMicroUsd: 6_500,
        costReported: true,
        domain: canaryDomain,
        errorCode: null,
        name: canaryName,
        outcome: "resolved",
        providerCompanyId: canaryExaId,
      },
    });
    expect(result).toEqual({
      lookupSent: true,
      marketCompanyId: companyId,
      outcome: "settled",
      resultCode: "confirmed",
      retryAfterMs: null,
      retryAt: null,
    });
  });

  it("confirms by the Member rule: a domain match, else a whole-name match, never a near name", async () => {
    const { dependencies, doors } = setup({
      lookups: [
        accepted([
          entity({
            name: "Canary Payments Quartz Labs",
            providerCompanyId: "exa-other",
            website: "https://other.example",
          }),
        ]),
      ],
    });
    const result = await runStep(dependencies);
    expect(recordedCommand(doors).record).toMatchObject({
      outcome: "unresolved",
      providerCompanyId: null,
    });
    expect(result).toMatchObject({
      lookupSent: true,
      resultCode: "not_matched",
    });
  });

  it("answers unresolved when Exa returns no company, and charges the lookup", async () => {
    const { dependencies, doors } = setup({ lookups: [accepted([])] });
    expect(await runStep(dependencies)).toMatchObject({
      marketCompanyId: null,
      resultCode: "not_matched",
    });
    expect(recordedCommand(doors).record).toMatchObject({
      costMicroUsd: 6_500,
      outcome: "unresolved",
    });
  });

  it("records an ambiguous answer, and a failed one that was sent", async () => {
    const ambiguous = setup({
      lookups: [
        {
          dispatched: true,
          errorCode: "provider_timeout",
          metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
          outcome: "ambiguous",
        },
      ],
    });
    expect(await runStep(ambiguous.dependencies)).toMatchObject({
      resultCode: "ambiguous",
    });
    expect(recordedCommand(ambiguous.doors).record).toMatchObject({
      errorCode: "provider_timeout",
      outcome: "ambiguous",
    });
    const failed = setup({
      lookups: [failedOutcome("provider_response_oversized")],
    });
    expect(await runStep(failed.dependencies)).toMatchObject({
      resultCode: "provider_failed",
    });
    expect(recordedCommand(failed.doors).record).toMatchObject({
      errorCode: "provider_response_oversized",
      outcome: "failed",
    });
  });

  it("ends configuration_unavailable with no gate, no begin and no lookup when the step is not available", async () => {
    const { admission, dependencies, doors, lookup } = setup({
      available: false,
    });
    const result = await runStep(dependencies);
    expect(result).toMatchObject({
      outcome: "settled",
      resultCode: "configuration_unavailable",
    });
    expect(doors.failMarketTrackingRequest).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      release: false,
      resultCode: "configuration_unavailable",
    });
    expect(admission.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(doors.beginMarketTrackingLookup).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("returns the claim's own answer when there is nothing to run", async () => {
    for (const claim of [
      { outcome: "stale" },
      { outcome: "not_found" },
      { outcome: "interrupted" },
    ] as const) {
      const { dependencies, doors, lookup } = setup({ claim });
      const result = await runStep(dependencies);
      expect(result.outcome).toBe(claim.outcome);
      expect(result.resultCode).toBe(
        claim.outcome === "interrupted" ? "lookup_interrupted" : null,
      );
      expect(doors.beginMarketTrackingLookup).not.toHaveBeenCalled();
      expect(lookup).not.toHaveBeenCalled();
    }
    const busy = setup({
      claim: { outcome: "busy", retryAt: "2026-11-29T12:11:00.000Z" },
    });
    expect(await runStep(busy.dependencies)).toMatchObject({
      outcome: "busy",
      retryAt: "2026-11-29T12:11:00.000Z",
    });
  });

  it("never sends a text that mentions a protected attribute, and the begin door ends the job", async () => {
    const { admission, dependencies, doors, lookup } = setup({
      begin: { outcome: "query_refused" },
      claim: claimed({ queryText: "Prefers women in senior roles" }),
    });
    const result = await runStep(dependencies);
    expect(doors.beginMarketTrackingLookup).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      skipReason: "query_refused",
    });
    expect(admission.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(doors.recordMarketTrackingLookup).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      lookupSent: false,
      outcome: "settled",
      resultCode: "query_refused",
    });
  });

  it("hands the job back when the shared gate stays busy, and ends it on the final round", async () => {
    const busy = {
      outcome: "waiting" as const,
      retryAfterMs: 60_000,
    };
    const first = setup({ admissions: [busy] });
    const released = await runStep(first.dependencies);
    expect(first.doors.failMarketTrackingRequest).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      release: true,
      resultCode: null,
    });
    expect(released).toMatchObject({
      outcome: "released",
      resultCode: null,
      retryAfterMs: 60_000,
    });
    expect(first.doors.beginMarketTrackingLookup).not.toHaveBeenCalled();
    const last = setup({ admissions: [busy] });
    const ended = await runStep(last.dependencies, true);
    expect(last.doors.failMarketTrackingRequest).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      release: false,
      resultCode: "gate_busy",
    });
    expect(ended).toMatchObject({
      outcome: "settled",
      resultCode: "gate_busy",
    });
  });

  it("ends gate_unavailable when the gate is unavailable", async () => {
    const { dependencies, doors, lookup } = setup({
      admissions: [{ outcome: "unavailable" }],
    });
    expect(await runStep(dependencies)).toMatchObject({
      outcome: "settled",
      resultCode: "gate_unavailable",
    });
    expect(doors.failMarketTrackingRequest).toHaveBeenCalledWith(
      expect.objectContaining({ resultCode: "gate_unavailable" }),
    );
    expect(lookup).not.toHaveBeenCalled();
  });

  it("settles a reached cap with no lookup and no record", async () => {
    const { dependencies, doors, lookup } = setup({
      begin: { outcome: "cap_reached" },
    });
    expect(await runStep(dependencies)).toMatchObject({
      lookupSent: false,
      outcome: "settled",
      resultCode: "cap_reached",
    });
    expect(lookup).not.toHaveBeenCalled();
    expect(doors.recordMarketTrackingLookup).not.toHaveBeenCalled();
  });

  it("treats a stale or refused begin as stale, with no lookup", async () => {
    for (const outcome of ["stale", "invalid_request"] as const) {
      const { dependencies, lookup } = setup({ begin: { outcome } });
      expect(await runStep(dependencies)).toMatchObject({
        lookupSent: false,
        outcome: "stale",
      });
      expect(lookup).not.toHaveBeenCalled();
    }
  });

  it("releases a rate-limited round and records the shared cooldown, then ends on the last", async () => {
    const limited = failedOutcome("provider_rate_limited", {
      dispatched: false,
      retryAfterMs: 90_000,
      retryable: true,
    });
    const first = setup({
      lookups: [limited],
      record: {
        marketCompanyId: null,
        outcome: "released",
        requestStatus: "pending",
      },
    });
    const released = await runStep(first.dependencies);
    expect(recordedCommand(first.doors)).toMatchObject({
      finalRound: false,
      record: { costMicroUsd: 0, outcome: "not_sent" },
    });
    expect(first.admission.recordExaCompanyLookupCooldown).toHaveBeenCalledWith(
      {
        admissionId: id(300),
        retryAfterMs: 90_000,
      },
    );
    expect(released).toEqual({
      lookupSent: true,
      marketCompanyId: null,
      outcome: "released",
      resultCode: null,
      retryAfterMs: 90_000,
      retryAt: null,
    });
    const last = setup({ lookups: [limited] });
    const ended = await runStep(last.dependencies, true);
    expect(recordedCommand(last.doors).finalRound).toBe(true);
    expect(ended).toMatchObject({
      outcome: "settled",
      resultCode: "provider_rate_limited",
    });
  });

  it("makes the third attempt the final round whatever the function says", async () => {
    const { dependencies, doors } = setup({
      claim: claimed({ finalAttempt: true }),
      lookups: [failedOutcome("provider_unavailable", { dispatched: false })],
    });
    await runStep(dependencies, false);
    expect(recordedCommand(doors).finalRound).toBe(true);
  });

  it("reads a call that was never sent for another reason as unavailable", async () => {
    const { dependencies } = setup({
      lookups: [failedOutcome("provider_timeout", { dispatched: false })],
    });
    expect(await runStep(dependencies, true)).toMatchObject({
      resultCode: "provider_unavailable",
    });
  });

  it("throws when the record is refused, with the lookup counted as sent so it is never repeated", async () => {
    for (const outcome of ["invalid_request", "not_found"] as const) {
      const { dependencies, lookup } = setup({
        record: { marketCompanyId: null, outcome, requestStatus: null },
      });
      await expect(runStep(dependencies)).rejects.toThrow(
        "market_tracking_record_refused",
      );
      expect(lookup).toHaveBeenCalledTimes(1);
    }
  });

  it("throws when the fail door refuses, and answers stale for a stale claim", async () => {
    const refused = setup({ available: false, fail: "invalid_request" });
    await expect(runStep(refused.dependencies)).rejects.toThrow(
      "market_tracking_fail_refused",
    );
    const stale = setup({ available: false, fail: "stale" });
    expect(await runStep(stale.dependencies)).toMatchObject({
      outcome: "stale",
    });
  });

  it("settles quietly when the record changed nothing", async () => {
    const { dependencies } = setup({
      record: {
        marketCompanyId: companyId,
        outcome: "unchanged",
        requestStatus: "tracked",
      },
    });
    expect(await runStep(dependencies)).toMatchObject({
      lookupSent: true,
      outcome: "settled",
      resultCode: null,
    });
  });

  it("carries identifiers and codes only: no name, domain, Exa id or Crustdata id", async () => {
    for (const options of [
      {},
      { lookups: [accepted([])] },
      { available: false },
      { begin: { outcome: "cap_reached" as const } },
      { admissions: [{ outcome: "waiting" as const, retryAfterMs: 60_000 }] },
    ] satisfies readonly Setup[]) {
      const { dependencies } = setup(options);
      const text = JSON.stringify(await runStep(dependencies));
      for (const secret of [
        canaryName,
        canaryDomain,
        canaryExaId,
        claimToken,
      ]) {
        expect(text).not.toContain(secret);
      }
    }
  });
});

describe("marketTrackingResultCodeOf", () => {
  const record = (
    outcome: Parameters<typeof marketTrackingResultCodeOf>[0]["outcome"],
    errorCode: Parameters<
      typeof marketTrackingResultCodeOf
    >[0]["errorCode"] = null,
  ) => marketTrackingResultCodeOf({ errorCode, outcome });

  it("gives each answer its code", () => {
    expect(record("resolved")).toBe("confirmed");
    expect(record("unresolved")).toBe("not_matched");
    expect(record("ambiguous", "provider_response_malformed")).toBe(
      "ambiguous",
    );
    expect(record("failed", "provider_unavailable")).toBe("provider_failed");
  });

  it("keeps the provider's refusal, rate limit or missing key for a call that was never sent", () => {
    for (const code of [
      "provider_rate_limited",
      "provider_not_configured",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_not_entitled",
    ] as const) {
      expect(record("not_sent", code)).toBe(code);
    }
    for (const code of [
      "provider_timeout",
      "provider_unavailable",
      "provider_invalid_request",
      "provider_response_over_cardinality",
    ] as const) {
      expect(record("not_sent", code)).toBe("provider_unavailable");
    }
  });
});

describe("deadLetterMarketTrackingRequest", () => {
  const envelope = {
    candidacyId: null,
    causationId: null,
    companyId: null,
    correlationId,
    outboxEventId: id(50),
    recordId: jobRunId,
    roleId: null,
    schemaVersion: 1,
  };

  it("dead-letters the job the envelope names", async () => {
    const doors = {
      deadLetterMarketTrackingRequest: vi.fn(async () => ({
        outcome: "dead_lettered" as const,
      })),
    };
    expect(await deadLetterMarketTrackingRequest(doors, envelope)).toEqual({
      outcome: "dead_lettered",
    });
    expect(doors.deadLetterMarketTrackingRequest).toHaveBeenCalledWith(
      jobRunId,
    );
  });

  it("is not_found for an envelope that does not parse, and calls nothing", async () => {
    const doors = { deadLetterMarketTrackingRequest: vi.fn() };
    for (const data of [
      null,
      {},
      { ...envelope, name: "Acme" },
      { ...envelope, roleId: id(60) },
    ]) {
      expect(await deadLetterMarketTrackingRequest(doors, data)).toEqual({
        outcome: "not_found",
      });
    }
    expect(doors.deadLetterMarketTrackingRequest).not.toHaveBeenCalled();
  });
});
