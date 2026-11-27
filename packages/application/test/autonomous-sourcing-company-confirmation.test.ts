import { describe, expect, it, vi } from "vitest";

import {
  addAutonomousSourcingTargetCompany,
  confirmAutonomousSourcingTargetCompany,
  deadLetterAutonomousSourcingTargetConfirmation,
  runAutonomousSourcingTargetConfirmationStep,
  type AutonomousSourcingConfirmationDependencies,
  type AutonomousSourcingTargetConfirmationStepDependencies,
  type AutonomousSourcingTargetListPort,
  type BeginAutonomousSourcingTargetConfirmationPortResult,
  type ClaimAutonomousSourcingTargetConfirmationPortResult,
  type SettleAutonomousSourcingTargetConfirmationPortResult,
  type SourcingChatExaAdmissionResult,
  type SourcingCompanyLookupCompany,
  type SourcingCompanyLookupOutcome,
  type SourcingCompanyLookupPort,
} from "../src/index.ts";

type Doors = AutonomousSourcingTargetConfirmationStepDependencies["doors"];

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const jobRunId = id(1);
const claimToken = id(2);
const correlationId = id(3);

const row = (
  overrides: Partial<SourcingCompanyLookupCompany> = {},
): SourcingCompanyLookupCompany => ({
  description: null,
  foundedYear: null,
  fundingTotalUsd: null,
  headcount: null,
  headquarters: null,
  latestRound: null,
  name: "Stripe, Inc.",
  providerCompanyId: "exa-stripe",
  website: "https://stripe.com/about",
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
    costMicroUsd: number | null;
  }> = {},
): SourcingCompanyLookupOutcome => ({
  dispatched: overrides.dispatched ?? true,
  errorCode,
  metadata: {
    costMicroUsd: overrides.costMicroUsd ?? null,
    requestId: null,
    retryAfterMs: overrides.retryAfterMs ?? null,
  },
  outcome: "failed",
  retryable: overrides.retryable ?? false,
});

const claimed = (
  overrides: Partial<
    Extract<
      ClaimAutonomousSourcingTargetConfirmationPortResult,
      { outcome: "claimed" }
    >
  > = {},
): ClaimAutonomousSourcingTargetConfirmationPortResult => ({
  claimToken,
  leaseExpiresAt: "2026-11-21T12:11:00.000Z",
  name: "Stripe",
  outcome: "claimed",
  queryText: "Stripe stripe.com",
  requestedDomain: "stripe.com",
  roleId: id(4),
  targetCompanyId: id(5),
  targetStatus: "pending_lookup",
  targetStatusReason: null,
  ...overrides,
});

type Setup = Readonly<{
  admissions?: readonly SourcingChatExaAdmissionResult[];
  begin?: BeginAutonomousSourcingTargetConfirmationPortResult | Error;
  claim?: ClaimAutonomousSourcingTargetConfirmationPortResult;
  lookups?: readonly SourcingCompanyLookupOutcome[];
  settle?: SettleAutonomousSourcingTargetConfirmationPortResult["outcome"];
}>;

function setup(options: Setup = {}) {
  let lookupCalls = 0;
  const lookup = vi.fn<SourcingCompanyLookupPort["lookup"]>(async () => {
    const scripted = options.lookups?.[lookupCalls];
    lookupCalls += 1;
    return scripted ?? accepted([row()]);
  });
  let admitCalls = 0;
  let clock = Date.parse("2026-11-21T12:00:00.000Z");
  const doors = {
    beginAutonomousSourcingTargetConfirmation: vi.fn<
      Doors["beginAutonomousSourcingTargetConfirmation"]
    >(async () => {
      const result = options.begin ?? {
        lookupId: id(200),
        outcome: "admitted" as const,
      };
      if (result instanceof Error) throw result;
      return result;
    }),
    claimAutonomousSourcingTargetConfirmation: vi.fn<
      Doors["claimAutonomousSourcingTargetConfirmation"]
    >(async () => options.claim ?? claimed()),
    deadLetterAutonomousSourcingTargetConfirmation: vi.fn<
      Doors["deadLetterAutonomousSourcingTargetConfirmation"]
    >(async () => ({ outcome: "dead_lettered" as const })),
    settleAutonomousSourcingTargetConfirmation: vi.fn<
      Doors["settleAutonomousSourcingTargetConfirmation"]
    >(async (command) => ({
      outcome: options.settle ?? (command.release ? "released" : "settled"),
    })),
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
  const stage = {
    recordAutonomousSourcingStageFacts: vi.fn(async () => ({
      outcome: "recorded" as const,
    })),
  };
  const dependencies: AutonomousSourcingTargetConfirmationStepDependencies = {
    admission,
    doors,
    lookup: { lookup, provider: "exa" },
    now: () => new Date(clock),
    sleep,
    stage,
  };
  return { admission, dependencies, doors, lookup, sleep, stage };
}

const runStep = (
  dependencies: AutonomousSourcingTargetConfirmationStepDependencies,
  finalRound = false,
) =>
  runAutonomousSourcingTargetConfirmationStep(dependencies, {
    correlationId,
    finalRound,
    jobRunId,
  });

describe("confirmAutonomousSourcingTargetCompany", () => {
  function shared(options: Setup & { queryText?: string } = {}) {
    const fixture = setup(options);
    const begin = vi.fn(async (skipReason: "query_refused" | null) =>
      skipReason === "query_refused"
        ? { admitted: false as const, refusal: "skipped" as const }
        : { admitted: true as const, lookupId: id(200) },
    );
    const dependencies: AutonomousSourcingConfirmationDependencies = {
      admission: fixture.admission,
      lookup: fixture.dependencies.lookup,
      now: fixture.dependencies.now!,
      sleep: fixture.sleep,
    };
    return { ...fixture, begin, dependencies };
  }
  const input = (
    begin: Parameters<
      typeof confirmAutonomousSourcingTargetCompany
    >[1]["begin"],
    overrides: Partial<
      Parameters<typeof confirmAutonomousSourcingTargetCompany>[1]
    > = {},
  ) => ({
    begin,
    company: {
      domain: "stripe.com",
      kind: "member" as const,
      name: "Stripe",
    },
    correlationId,
    latestWaitEnd: new Date("2026-11-21T12:00:10.000Z"),
    queryText: "Stripe stripe.com",
    ...overrides,
  });

  it("asks the gate, then the begin door, then the provider once, and returns the answer to persist", async () => {
    const { admission, begin, dependencies, lookup } = shared();
    const order: string[] = [];
    admission.admitExaCompanyLookup.mockImplementationOnce(async () => {
      order.push("gate");
      return { admissionId: id(300), outcome: "admitted" as const };
    });
    const result = await confirmAutonomousSourcingTargetCompany(
      dependencies,
      input(async (skipReason) => {
        order.push("begin");
        return begin(skipReason);
      }),
    );
    lookup.mock.calls.forEach(() => order.push("lookup"));

    expect(order).toEqual(["gate", "begin", "lookup"]);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith(
      { numResults: 5, query: "Stripe stripe.com" },
      expect.objectContaining({ correlationId }),
    );
    expect(result).toMatchObject({
      kind: "looked_up",
      lookupId: id(200),
      rateLimited: false,
      record: {
        costMicroUsd: 6_500,
        costReported: true,
        domain: "stripe.com",
        name: "Stripe, Inc.",
        outcome: "resolved",
        providerCompanyId: "exa-stripe",
      },
    });
  });

  it("confirms a Role Brain company by the words of its item and a Member's by its website", async () => {
    const rows = [row({ name: "Stripe, Inc.", website: "https://stripe.com" })];
    const mentioned = shared({ lookups: [accepted(rows)] });
    expect(
      await confirmAutonomousSourcingTargetCompany(
        mentioned.dependencies,
        input(mentioned.begin, {
          company: { kind: "mentioned", sourceText: "Stripe, payments" },
          queryText: "Stripe, payments",
        }),
      ),
    ).toMatchObject({ record: { outcome: "resolved" } });
    const memberByWebsite = shared({
      lookups: [accepted([row({ name: "Something Else Entirely" })])],
    });
    expect(
      await confirmAutonomousSourcingTargetCompany(
        memberByWebsite.dependencies,
        input(memberByWebsite.begin),
      ),
    ).toMatchObject({ record: { outcome: "resolved" } });
    const memberMismatch = shared({
      lookups: [accepted([row({ website: "https://other.example" })])],
    });
    expect(
      await confirmAutonomousSourcingTargetCompany(
        memberMismatch.dependencies,
        input(memberMismatch.begin),
      ),
    ).toMatchObject({ record: { outcome: "unresolved" } });
  });

  it("never sends protected text, and asks the begin door only to skip it", async () => {
    const { admission, begin, dependencies, lookup } = shared();
    const result = await confirmAutonomousSourcingTargetCompany(
      dependencies,
      input(begin, { queryText: "Founders who are female" }),
    );

    expect(result).toEqual({ kind: "query_refused", refusal: "skipped" });
    expect(begin).toHaveBeenCalledTimes(1);
    expect(begin).toHaveBeenCalledWith("query_refused");
    expect(admission.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("returns a begin refusal untouched and sends nothing", async () => {
    const { dependencies, lookup } = shared();
    const result = await confirmAutonomousSourcingTargetCompany(
      dependencies,
      input(async () => ({
        admitted: false as const,
        refusal: "monthly_cap_reached" as const,
      })),
    );
    expect(result).toEqual({
      kind: "not_begun",
      refusal: "monthly_cap_reached",
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("records the shared cooldown before it returns a 429 and marks the lookup not sent", async () => {
    const { admission, begin, dependencies } = shared({
      lookups: [
        failedOutcome("provider_rate_limited", {
          dispatched: false,
          retryAfterMs: 12_000,
          retryable: true,
        }),
      ],
    });
    const result = await confirmAutonomousSourcingTargetCompany(
      dependencies,
      input(begin),
    );
    expect(admission.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: id(300),
      retryAfterMs: 12_000,
    });
    expect(result).toMatchObject({
      kind: "looked_up",
      rateLimited: true,
      record: {
        costMicroUsd: 0,
        errorCode: "provider_rate_limited",
        outcome: "not_sent",
      },
      retryAfterMs: 12_000,
    });
  });

  it("names a refusal of the engine itself and an unavailable provider", async () => {
    for (const code of [
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_not_entitled",
    ] as const) {
      const { begin, dependencies } = shared({
        lookups: [failedOutcome(code, { dispatched: false })],
      });
      expect(
        await confirmAutonomousSourcingTargetCompany(
          dependencies,
          input(begin),
        ),
      ).toMatchObject({
        providerRefusal: code,
        record: { outcome: "not_sent" },
      });
    }
    for (const code of [
      "provider_not_configured",
      "provider_unavailable",
      "provider_timeout",
    ] as const) {
      const { begin, dependencies } = shared({
        lookups: [
          failedOutcome(code, {
            dispatched: code !== "provider_not_configured",
          }),
        ],
      });
      expect(
        await confirmAutonomousSourcingTargetCompany(
          dependencies,
          input(begin),
        ),
      ).toMatchObject({ providerUnavailable: true });
    }
  });

  it("returns a busy gate without calling the begin door or the provider", async () => {
    const { begin, dependencies, lookup } = shared({
      admissions: [{ outcome: "waiting", retryAfterMs: 9_000 }],
    });
    const result = await confirmAutonomousSourcingTargetCompany(
      dependencies,
      input(begin),
    );
    expect(result).toEqual({ kind: "gate_busy", retryAfterMs: 9_000 });
    expect(begin).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("returns an unavailable gate without calling the begin door or the provider", async () => {
    const { begin, dependencies, lookup } = shared({
      admissions: [{ outcome: "unavailable" }],
    });
    expect(
      await confirmAutonomousSourcingTargetCompany(dependencies, input(begin)),
    ).toEqual({ kind: "gate_unavailable" });
    expect(begin).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe("runAutonomousSourcingTargetConfirmationStep", () => {
  it("confirms a company by its website, with one lookup, and settles the job with the answer", async () => {
    const { dependencies, doors, lookup } = setup();
    const result = await runStep(dependencies);

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(
      doors.beginAutonomousSourcingTargetConfirmation,
    ).toHaveBeenCalledWith({ claimToken, jobRunId, skipReason: null });
    expect(
      doors.settleAutonomousSourcingTargetConfirmation,
    ).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      lookup: {
        costMicroUsd: 6_500,
        costReported: true,
        domain: "stripe.com",
        errorCode: null,
        lookupId: id(200),
        name: "Stripe, Inc.",
        outcome: "resolved",
        providerCompanyId: "exa-stripe",
      },
      release: false,
      resultCode: "confirmed",
    });
    expect(result).toEqual({
      lookupSent: true,
      outcome: "settled",
      resultCode: "confirmed",
      retryAfterMs: null,
      retryAt: null,
    });
  });

  it("keeps the website the Member typed when it confirms a company by name and the provider reported none", async () => {
    const { dependencies, doors } = setup({
      claim: claimed({ name: "Stripe", requestedDomain: "stripe.example" }),
      lookups: [accepted([row({ website: null })])],
    });
    await runStep(dependencies);
    expect(
      doors.settleAutonomousSourcingTargetConfirmation.mock.calls[0]![0].lookup,
    ).toMatchObject({ domain: "stripe.example", outcome: "resolved" });
  });

  it("sends the name alone when the Member gave no website and confirms it only by name", async () => {
    const { dependencies, doors, lookup } = setup({
      claim: claimed({ queryText: "Stripe", requestedDomain: null }),
    });
    await runStep(dependencies);
    expect(lookup).toHaveBeenCalledWith(
      { numResults: 5, query: "Stripe" },
      expect.anything(),
    );
    expect(
      doors.settleAutonomousSourcingTargetConfirmation.mock.calls[0]![0],
    ).toMatchObject({ resultCode: "confirmed" });
  });

  it("settles a company the provider does not know as not confirmed", async () => {
    const { dependencies, doors } = setup({
      lookups: [
        accepted([row({ name: "Other", website: "https://x.example" })]),
      ],
    });
    const result = await runStep(dependencies);
    expect(result).toMatchObject({
      lookupSent: true,
      outcome: "settled",
      resultCode: "not_confirmed",
    });
    expect(
      doors.settleAutonomousSourcingTargetConfirmation.mock.calls[0]![0].lookup,
    ).toMatchObject({ domain: null, name: null, outcome: "unresolved" });
  });

  it("settles an ambiguous lookup as uncertain at the standard price", async () => {
    const { dependencies, doors } = setup({
      lookups: [
        {
          dispatched: true,
          errorCode: "provider_timeout",
          metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
          outcome: "ambiguous",
        },
      ],
    });
    const result = await runStep(dependencies);
    expect(result).toMatchObject({ resultCode: "uncertain" });
    expect(
      doors.settleAutonomousSourcingTargetConfirmation.mock.calls[0]![0].lookup,
    ).toMatchObject({
      costReported: false,
      errorCode: "provider_timeout",
      outcome: "ambiguous",
    });
  });

  it("settles a company the claim finds already interrupted as uncertain, with no provider call", async () => {
    const { dependencies, doors, lookup } = setup({
      claim: claimed({
        targetStatus: "not_found",
        targetStatusReason: "lookup_interrupted",
      }),
    });
    const result = await runStep(dependencies);
    expect(lookup).not.toHaveBeenCalled();
    expect(
      doors.beginAutonomousSourcingTargetConfirmation,
    ).not.toHaveBeenCalled();
    expect(
      doors.settleAutonomousSourcingTargetConfirmation,
    ).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      lookup: null,
      release: false,
      resultCode: "uncertain",
    });
    expect(result).toMatchObject({
      lookupSent: false,
      resultCode: "uncertain",
    });
  });

  it("settles a company the claim finds already settled without a provider call", async () => {
    const { dependencies, doors, lookup } = setup({
      claim: claimed({ targetStatus: "queued" }),
    });
    const result = await runStep(dependencies);
    expect(lookup).not.toHaveBeenCalled();
    expect(
      doors.settleAutonomousSourcingTargetConfirmation.mock.calls[0]![0],
    ).toMatchObject({ lookup: null, resultCode: "already_settled" });
    expect(result).toMatchObject({ resultCode: "already_settled" });
  });

  it.each([
    ["skipped", "refused"],
    ["already_dispatched", "already_settled"],
    ["target_removed", "target_removed"],
    ["company_excluded", "company_excluded"],
    ["role_inactive", "role_inactive"],
    ["monthly_cap_reached", "monthly_cap_reached"],
  ] as const)(
    "settles with %s when the begin door says so, and sends nothing",
    async (outcome, resultCode) => {
      const { dependencies, doors, lookup } = setup({ begin: { outcome } });
      const result = await runStep(dependencies);
      expect(lookup).not.toHaveBeenCalled();
      expect(
        doors.settleAutonomousSourcingTargetConfirmation.mock.calls[0]![0],
      ).toMatchObject({ lookup: null, release: false, resultCode });
      expect(result).toMatchObject({
        lookupSent: false,
        outcome: "settled",
        resultCode,
      });
    },
  );

  it("ends the step stale, settling nothing, when the begin door says the claim is gone", async () => {
    for (const outcome of ["stale", "invalid_request"] as const) {
      const { dependencies, doors, lookup } = setup({ begin: { outcome } });
      expect(await runStep(dependencies)).toMatchObject({ outcome: "stale" });
      expect(lookup).not.toHaveBeenCalled();
      expect(
        doors.settleAutonomousSourcingTargetConfirmation,
      ).not.toHaveBeenCalled();
    }
  });

  it("never sends protected text and settles it as refused", async () => {
    const { admission, dependencies, doors, lookup } = setup({
      begin: { outcome: "skipped" },
      claim: claimed({ name: "Women only", queryText: "Women only" }),
    });
    const result = await runStep(dependencies);
    expect(
      doors.beginAutonomousSourcingTargetConfirmation,
    ).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      skipReason: "query_refused",
    });
    expect(admission.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(result).toMatchObject({ resultCode: "refused" });
  });

  it("records the cooldown, hands the job back for another round and sends nothing again on a 429", async () => {
    const { admission, dependencies, doors, lookup } = setup({
      lookups: [
        failedOutcome("provider_rate_limited", {
          dispatched: false,
          retryAfterMs: 20_000,
          retryable: true,
        }),
      ],
    });
    const result = await runStep(dependencies);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(admission.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: id(300),
      retryAfterMs: 20_000,
    });
    expect(
      doors.settleAutonomousSourcingTargetConfirmation.mock.calls[0]![0],
    ).toMatchObject({
      lookup: { costMicroUsd: 0, outcome: "not_sent" },
      release: true,
      resultCode: null,
    });
    expect(result).toEqual({
      lookupSent: true,
      outcome: "released",
      resultCode: null,
      retryAfterMs: 20_000,
      retryAt: null,
    });
  });

  it("bounds how long a job waits for the provider's retry", async () => {
    const { dependencies } = setup({
      lookups: [
        failedOutcome("provider_rate_limited", {
          dispatched: false,
          retryAfterMs: 3_600_000,
          retryable: true,
        }),
      ],
    });
    expect(await runStep(dependencies)).toMatchObject({
      outcome: "released",
      retryAfterMs: 60_000,
    });
  });

  it("ends the job as rate limited on the final round instead of handing it back", async () => {
    const { dependencies, doors } = setup({
      lookups: [
        failedOutcome("provider_rate_limited", {
          dispatched: false,
          retryable: true,
        }),
      ],
    });
    const result = await runStep(dependencies, true);
    expect(
      doors.settleAutonomousSourcingTargetConfirmation.mock.calls[0]![0],
    ).toMatchObject({ release: false, resultCode: "provider_rate_limited" });
    expect(result).toMatchObject({
      outcome: "settled",
      resultCode: "provider_rate_limited",
    });
  });

  it("hands the job back when the shared gate is busy, and ends it on the final round", async () => {
    const waiting = setup({
      admissions: [{ outcome: "waiting", retryAfterMs: 30_000 }],
    });
    expect(await runStep(waiting.dependencies)).toMatchObject({
      lookupSent: false,
      outcome: "released",
      retryAfterMs: 30_000,
    });
    expect(waiting.lookup).not.toHaveBeenCalled();
    expect(
      waiting.doors.settleAutonomousSourcingTargetConfirmation.mock
        .calls[0]![0],
    ).toMatchObject({ lookup: null, release: true });

    const last = setup({
      admissions: [{ outcome: "waiting", retryAfterMs: 30_000 }],
    });
    expect(await runStep(last.dependencies, true)).toMatchObject({
      outcome: "settled",
      resultCode: "provider_rate_limited",
    });
  });

  it("fails the job with a named reason when the gate or the provider is not available", async () => {
    const gate = setup({ admissions: [{ outcome: "unavailable" }] });
    expect(await runStep(gate.dependencies)).toMatchObject({
      resultCode: "provider_unavailable",
    });
    expect(gate.lookup).not.toHaveBeenCalled();

    const keyless = setup({
      lookups: [
        failedOutcome("provider_not_configured", { dispatched: false }),
      ],
    });
    const result = await runStep(keyless.dependencies);
    expect(result).toMatchObject({
      lookupSent: true,
      outcome: "settled",
      resultCode: "provider_not_configured",
    });
    expect(
      keyless.doors.settleAutonomousSourcingTargetConfirmation.mock
        .calls[0]![0],
    ).toMatchObject({
      lookup: {
        costMicroUsd: 0,
        errorCode: "provider_not_configured",
        outcome: "not_sent",
      },
    });
  });

  it.each([
    ["provider_authentication_failed"],
    ["provider_credits_exhausted"],
    ["provider_not_entitled"],
  ] as const)(
    "names a %s refusal of the engine as the job's reason",
    async (code) => {
      const { dependencies } = setup({
        lookups: [failedOutcome(code, { dispatched: false })],
      });
      expect(await runStep(dependencies)).toMatchObject({ resultCode: code });
    },
  );

  it("fails the job as unavailable when a dispatched lookup failed", async () => {
    const { dependencies, doors } = setup({
      lookups: [failedOutcome("provider_response_malformed")],
    });
    expect(await runStep(dependencies)).toMatchObject({
      resultCode: "provider_unavailable",
    });
    expect(
      doors.settleAutonomousSourcingTargetConfirmation.mock.calls[0]![0].lookup,
    ).toMatchObject({ outcome: "failed" });
  });

  it("returns busy with the lease end without touching the provider", async () => {
    const { dependencies, doors, lookup } = setup({
      claim: { outcome: "busy", retryAt: "2026-11-21T12:11:00.000Z" },
    });
    expect(await runStep(dependencies)).toEqual({
      lookupSent: false,
      outcome: "busy",
      resultCode: null,
      retryAfterMs: null,
      retryAt: "2026-11-21T12:11:00.000Z",
    });
    expect(lookup).not.toHaveBeenCalled();
    expect(
      doors.beginAutonomousSourcingTargetConfirmation,
    ).not.toHaveBeenCalled();
  });

  it("ends a stale or missing claim without a provider call", async () => {
    for (const outcome of ["stale", "not_found"] as const) {
      const { dependencies, lookup } = setup({ claim: { outcome } });
      expect(await runStep(dependencies)).toMatchObject({ outcome });
      expect(lookup).not.toHaveBeenCalled();
    }
  });

  it("reports stale, with the lookup it sent, when the settle finds the claim gone", async () => {
    const { dependencies, lookup } = setup({ settle: "stale" });
    expect(await runStep(dependencies)).toMatchObject({
      lookupSent: true,
      outcome: "stale",
      resultCode: null,
    });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("propagates a settle the database refuses after exactly one provider call", async () => {
    for (const outcome of ["invalid_request", "not_found"] as const) {
      const { dependencies, lookup } = setup({ settle: outcome });
      await expect(runStep(dependencies)).rejects.toThrow(
        "autonomous_sourcing_target_confirmation_settle_refused",
      );
      expect(lookup).toHaveBeenCalledTimes(1);
    }
  });

  it("propagates a settle that throws, and a second step cannot send the company again on its own", async () => {
    const { dependencies, doors, lookup } = setup();
    doors.settleAutonomousSourcingTargetConfirmation.mockRejectedValueOnce(
      new Error("down"),
    );
    await expect(runStep(dependencies)).rejects.toThrow("down");
    expect(lookup).toHaveBeenCalledTimes(1);
    // The row the failed attempt left dispatching is settled by the next claim,
    // which then reports the company as no longer pending.
    doors.claimAutonomousSourcingTargetConfirmation.mockResolvedValueOnce(
      claimed({
        targetStatus: "not_found",
        targetStatusReason: "lookup_interrupted",
      }),
    );
    expect(await runStep(dependencies)).toMatchObject({
      lookupSent: false,
      resultCode: "uncertain",
    });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("propagates a begin door that throws before any provider call", async () => {
    const { dependencies, lookup } = setup({ begin: new Error("down") });
    await expect(runStep(dependencies)).rejects.toThrow("down");
    expect(lookup).not.toHaveBeenCalled();
  });

  it("carries only identifiers, codes and counts in its result", async () => {
    const { dependencies } = setup();
    const serialised = JSON.stringify(await runStep(dependencies));
    expect(serialised).not.toMatch(/stripe/iu);
  });
});

describe("deadLetterAutonomousSourcingTargetConfirmation", () => {
  const envelope = {
    candidacyId: null,
    causationId: null,
    companyId: id(10),
    correlationId: id(11),
    outboxEventId: id(12),
    recordId: jobRunId,
    roleId: id(13),
    schemaVersion: 1,
  };

  it("dead-letters the job the original event named", async () => {
    const { doors } = setup();
    expect(
      await deadLetterAutonomousSourcingTargetConfirmation(doors, envelope),
    ).toEqual({ outcome: "dead_lettered" });
    expect(
      doors.deadLetterAutonomousSourcingTargetConfirmation,
    ).toHaveBeenCalledWith(jobRunId);
  });

  it("is not found, and touches no job, when the envelope no longer parses", async () => {
    const { doors } = setup();
    for (const bad of [
      null,
      {},
      { ...envelope, recordId: "not-a-uuid" },
      { ...envelope, name: "Stripe" },
    ]) {
      expect(
        await deadLetterAutonomousSourcingTargetConfirmation(doors, bad),
      ).toEqual({ outcome: "not_found" });
    }
    expect(
      doors.deadLetterAutonomousSourcingTargetConfirmation,
    ).not.toHaveBeenCalled();
  });

  it("passes a busy lease back so the caller can wait through it", async () => {
    const { doors } = setup();
    doors.deadLetterAutonomousSourcingTargetConfirmation.mockResolvedValueOnce({
      outcome: "busy",
      retryAt: "2026-11-21T12:11:00.000Z",
    });
    expect(
      await deadLetterAutonomousSourcingTargetConfirmation(doors, envelope),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-21T12:11:00.000Z" });
  });
});

describe("addAutonomousSourcingTargetCompany", () => {
  it("passes the command through the port and returns its answer unchanged", async () => {
    const answer = {
      existingTargetCompanyId: null,
      jobRunId: id(2),
      outboxEventId: id(3),
      outcome: "requested" as const,
      targetCompanyId: id(1),
      wasReplayed: false,
    };
    const port = {
      addAutonomousSourcingTargetCompany: vi.fn<
        AutonomousSourcingTargetListPort["addAutonomousSourcingTargetCompany"]
      >(async () => answer),
    };
    const command = {
      actorAuthUserId: id(7),
      actorMemberId: id(8),
      correlationId: id(9),
      domain: "stripe.com",
      idempotencyKey: id(10),
      name: "Stripe",
      roleId: id(4),
    };
    expect(await addAutonomousSourcingTargetCompany(port, command)).toBe(
      answer,
    );
    expect(port.addAutonomousSourcingTargetCompany).toHaveBeenCalledWith(
      command,
    );
  });
});
