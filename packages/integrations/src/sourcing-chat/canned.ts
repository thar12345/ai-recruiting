import type {
  SourcingChatAgentOutcome,
  SourcingChatAgentPort,
  SourcingChatAgentRequest,
} from "@provena/application";

/**
 * F3's placeholder agent: deterministic, network-free, and blind to the
 * message text. F4 (PRO-254) replaces this with a real OpenAI adapter over
 * the same port; nothing here reads `request.memberMessage` -- the plumbing
 * this ticket proves works the same regardless of what a real agent decides.
 *
 * A first turn (no base spec) returns a fixed valid spec. A later turn
 * (an existing base spec) returns that spec plus one fixed extra chip when it
 * is absent, or the base spec unchanged when the chip is already there --
 * proving the "unchanged spec" path end to end without a real model.
 */

const firstSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze([
        "Founding Account Executive",
        "Account Executive",
      ]),
    }),
    Object.freeze({
      companyIds: null,
      field: "current_seniority",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Senior"]),
    }),
  ]),
  ranking: Object.freeze([
    Object.freeze({
      kind: "signal",
      signal: "title_match",
      text: null,
      weight: "high",
    }),
  ]),
  sort: "stable",
});

const extraChipField = "person_country";
const extraChipValue = "United States";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True when the base spec already carries the country filter this agent adds. */
function hasExtraChip(baseSpec: unknown): boolean {
  if (!isRecord(baseSpec) || !Array.isArray(baseSpec.filters)) return false;
  return baseSpec.filters.some(
    (filter) =>
      isRecord(filter) &&
      filter.field === extraChipField &&
      filter.mode === "include",
  );
}

function withExtraChip(baseSpec: unknown): unknown {
  if (!isRecord(baseSpec) || !Array.isArray(baseSpec.filters)) {
    return baseSpec;
  }
  return Object.freeze({
    ...baseSpec,
    filters: Object.freeze([
      ...baseSpec.filters,
      Object.freeze({
        companyIds: null,
        field: extraChipField,
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: Object.freeze([extraChipValue]),
      }),
    ]),
  });
}

const firstTurnReply =
  "I set up a starting search: founding and regular account executives, " +
  "ranked by title match. This is a placeholder agent -- a real one lands soon.";

const laterTurnReplyWithChip =
  "I added a United States location filter to what you already had. This " +
  "is a placeholder agent -- a real one lands soon.";

const laterTurnReplyUnchanged =
  "That filter is already part of the search, so nothing changed. This is " +
  "a placeholder agent -- a real one lands soon.";

/** Deterministic, provider-free stand-in for the real sourcing chat agent. */
export const cannedSourcingChatAgent: SourcingChatAgentPort = Object.freeze({
  respond: (
    request: SourcingChatAgentRequest,
  ): Promise<SourcingChatAgentOutcome> => {
    const hasBase = request.baseSpec !== null && request.baseSpec !== undefined;
    if (!hasBase) {
      return Promise.resolve(
        Object.freeze({
          costMinor: 0,
          inputTokenCount: 0,
          outcome: "drafted" as const,
          outputTokenCount: 0,
          reply: firstTurnReply,
          spec: firstSpec,
        }),
      );
    }

    const alreadyHasChip = hasExtraChip(request.baseSpec);
    return Promise.resolve(
      Object.freeze({
        costMinor: 0,
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        reply: alreadyHasChip
          ? laterTurnReplyUnchanged
          : laterTurnReplyWithChip,
        spec: alreadyHasChip
          ? request.baseSpec
          : withExtraChip(request.baseSpec),
      }),
    );
  },
});
