import { vi } from "vitest";

import type { SourcingChatTurnOutputLenientV6 } from "@provena/contracts";

import type {
  SourcingChatExaAdmission,
  SourcingCompanyLookupCompany,
  SourcingCompanyLookupOutcome,
  SourcingCompanyLookupPort,
} from "../src/index.ts";

/** Synthetic companies only: invented names and ids, no real organisation. */
export function syntheticCompany(
  index: number,
  overrides: Partial<SourcingCompanyLookupCompany> = {},
): SourcingCompanyLookupCompany {
  return Object.freeze({
    description: null,
    foundedYear: 2018,
    fundingTotalUsd: 12_000_000,
    headcount: 120,
    headquarters: Object.freeze({
      address: null,
      city: "Synthetic City",
      country: "Nowhere",
      postalCode: null,
    }),
    latestRound: Object.freeze({
      amountUsd: 9_000_000,
      date: "2024-05-01",
      name: "Series A",
    }),
    name: `Northwind Synthetic ${String(index)}`,
    providerCompanyId: `synthetic-company-${String(index)}`,
    ...overrides,
  });
}

export function acceptedLookup(
  companies: readonly SourcingCompanyLookupCompany[],
  costMicroUsd: number | null = 7_000,
): SourcingCompanyLookupOutcome {
  return Object.freeze({
    dispatched: true as const,
    metadata: Object.freeze({
      costMicroUsd,
      requestId: "synthetic-request",
      retryAfterMs: null,
    }),
    outcome: "accepted" as const,
    value: Object.freeze(companies),
  });
}

export function rateLimitedLookup(
  retryAfterMs: number | null,
): SourcingCompanyLookupOutcome {
  return Object.freeze({
    dispatched: true as const,
    errorCode: "provider_rate_limited" as const,
    metadata: Object.freeze({
      costMicroUsd: null,
      requestId: null,
      retryAfterMs,
    }),
    outcome: "failed" as const,
    retryable: true,
  });
}

export function ambiguousLookup(): SourcingCompanyLookupOutcome {
  return Object.freeze({
    dispatched: true as const,
    errorCode: "provider_timeout" as const,
    metadata: Object.freeze({
      costMicroUsd: null,
      requestId: null,
      retryAfterMs: null,
    }),
    outcome: "ambiguous" as const,
  });
}

export function lookupPort(
  outcome: SourcingCompanyLookupOutcome = acceptedLookup([syntheticCompany(1)]),
): SourcingCompanyLookupPort & { lookup: ReturnType<typeof vi.fn> } {
  return Object.freeze({
    lookup: vi.fn().mockResolvedValue(outcome),
    provider: "exa" as const,
  });
}

export function admission(overrides: Partial<SourcingChatExaAdmission> = {}) {
  return {
    admitExaCompanyLookup: vi
      .fn()
      .mockResolvedValue({ admissionId: "admission-1", outcome: "admitted" }),
    recordExaCompanyLookupCooldown: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

/** A checklist spec v2 as the model would write it, with the pieces a test
 * overrides. */
export function specV2(overrides: Record<string, unknown> = {}) {
  return {
    definitions: [],
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    queryPlan: {
      schemaVersion: 1,
      variants: [
        {
          numResults: 100,
          query:
            "sales development representatives at a high-growth startup in Synthetic City",
        },
      ],
    },
    ranking: [],
    requirements: [],
    schemaVersion: 2,
    ...overrides,
  };
}

/** One null-padded predicate, as the model's flat JSON Schema produces it. */
export function predicate(
  kind: string,
  fields: Record<string, unknown>,
): Record<string, unknown> {
  return {
    companyIds: null,
    definitionId: null,
    kind,
    max: null,
    min: null,
    minMonths: null,
    quantifier: null,
    scope: null,
    text: null,
    value: null,
    values: null,
    ...fields,
  };
}

export function requirement(
  id: string,
  rule: Record<string, unknown>,
  origin = "agent",
) {
  return {
    allowance: { max: null, min: null },
    id,
    label: `Requirement ${id}`,
    origin,
    rule,
  };
}

export const employerRule = (
  ids: readonly string[],
  names: readonly string[],
) =>
  predicate("employer", {
    companyIds: [...ids],
    quantifier: "any",
    values: [...names],
  });

export function proposalPayload(
  spec: unknown = specV2(),
  overrides: Record<string, unknown> = {},
) {
  return {
    additions: [{ end: 30, start: 20 }],
    promptText:
      "Sales development representatives in Synthetic City who worked at a high-growth startup.",
    spec,
    ...overrides,
  };
}

export function envelope(
  overrides: Record<string, unknown> = {},
): SourcingChatTurnOutputLenientV6 {
  return {
    assumptions: [],
    components: [],
    kind: "answer",
    proposal: null,
    questions: null,
    reply: "Here is what I found.",
    schemaVersion: 6,
    ...overrides,
  } as SourcingChatTurnOutputLenientV6;
}

export const locationQuestion = {
  allowFreeText: true,
  defaultOptionId: null,
  id: "location-scope",
  options: [
    { id: "metro", label: "The metro area" },
    { id: "city", label: "The city only" },
  ],
  prompt: "Which locations count?",
};
