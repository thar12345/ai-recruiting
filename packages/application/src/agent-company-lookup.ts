/**
 * PRO-585. One company lookup for the agent chat, run by the workflows app: the
 * web holds no provider key, so its `company_lookup` tool asks the workflows
 * route, and the route runs this. The order is fixed: refuse a query that asks for
 * age or gender, wait for the shared Exa gate, record that the call is being
 * sent (which also enforces the turn's ten-lookup cap), make exactly one
 * provider call, record what it cost, and keep only rows with a usable id and
 * name. The provider has no idempotency key, so nothing here retries a call.
 */

import {
  agentCompanyLookupBudgetMilliseconds,
  agentCompanyLookupMaximumPerTurn,
  agentCompanyLookupMaximumDomainLength,
  agentCompanyLookupMaximumResults,
  agentCompanyLookupRequestSchema,
  isCanonicalWireLiteral,
  sourcingProviderCompanyIdMaximumLength,
  textMentionsProtectedAttribute,
  type AgentCompanyLookupCompany,
  type AgentCompanyLookupFailureCode,
  type AgentCompanyLookupRequest,
} from "@provena/contracts";

import {
  isEmployerIdentityDomain,
  normalizeCompanyWebsiteDomain,
} from "@provena/domain";

import { isUuid } from "./agent-conversation.ts";
import type { SourcingChatExaAdmission } from "./sourcing-chat-tools.ts";
import {
  boundSourcingCompanyDescription,
  type SourcingCompanyLookupPort,
} from "./sourcing-company-lookup-port.ts";

/** The worker doors around the provider call. */
export type BeginAgentCompanyLookupOutcome = Readonly<{
  outcome:
    | "admitted"
    | "already_dispatched"
    | "cap_reached"
    | "invalid_request"
    | "not_found"
    | "stale";
}>;

export type RecordAgentCompanyLookupCostOutcome = Readonly<{
  outcome: "invalid_request" | "not_found" | "recorded" | "unchanged";
}>;

export interface AgentCompanyLookupPort {
  beginAgentCompanyLookup(
    command: Readonly<{ toolCallId: string; turnId: string }>,
  ): Promise<BeginAgentCompanyLookupOutcome>;
  recordAgentCompanyLookupCost(
    command: Readonly<{ costMicroUsd: number; toolCallId: string }>,
  ): Promise<RecordAgentCompanyLookupCostOutcome>;
}

export type AgentCompanyLookupDependencies = Readonly<{
  admission: SourcingChatExaAdmission;
  doors: AgentCompanyLookupPort;
  lookup: SourcingCompanyLookupPort;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
}>;

export type AgentCompanyLookupResult =
  | Readonly<{
      companies: readonly AgentCompanyLookupCompany[];
      /** False when the provider charged and the cost could not be saved. */
      costRecorded: boolean;
      droppedCount: number;
      ok: true;
    }>
  | Readonly<{
      code: AgentCompanyLookupFailureCode;
      costRecorded: boolean;
      ok: false;
    }>;

/**
 * The shared gate admits one Exa request per spacing interval, and a turn's
 * lookups often start together, waking together each time; one wins each round.
 * So a lookup may try once more than a turn can have lookups, never waits
 * longer than this at a time, and stops once a provider call would no longer fit
 * the budget. Three tries left the fourth of five parallel lookups refused
 * without ever being sent.
 */
const maximumGateAttempts = agentCompanyLookupMaximumPerTurn + 1;
const maximumGateWaitMilliseconds = 2_000;
/** A provider call with less time than this left is not worth paying for. */
const minimumProviderMilliseconds = 5_000;
const defaultCooldownMilliseconds = 5_000;
const maximumCooldownMilliseconds = 3_600_000;
const maximumCostMicroUsd = 1_000_000_000;
const maximumTextLength = 100;
const maximumDescriptionLength = 300;
const maximumRoundDateLength = 40;
const maximumMoneyUsd = 1e13;
const maximumHeadcount = 10_000_000;

/**
 * Sites that describe a company without being it. A provider result whose
 * address sits on one of these (or a subdomain) names no company website, so
 * the lookup reports no domain rather than one the Member might confirm as the
 * company's own.
 */
const aggregatorDomains: readonly string[] = [
  "angel.co",
  "apollo.io",
  "bloomberg.com",
  "built-in.com",
  "builtin.com",
  "cbinsights.com",
  "crunchbase.com",
  "dnb.com",
  "facebook.com",
  "github.com",
  "glassdoor.com",
  "indeed.com",
  "instagram.com",
  "linkedin.com",
  "medium.com",
  "owler.com",
  "pitchbook.com",
  "rocketreach.co",
  "tiktok.com",
  "tracxn.com",
  "twitter.com",
  "wellfound.com",
  "wikipedia.org",
  "x.com",
  "youtube.com",
  "zoominfo.com",
];

/** The company's own bare host from a provider result address, or null. */
export function providerCompanyDomainOf(
  website: string | null | undefined,
): string | null {
  const domain = normalizeCompanyWebsiteDomain(website);
  if (
    domain === null ||
    domain.length < 4 ||
    domain.length > agentCompanyLookupMaximumDomainLength ||
    !isEmployerIdentityDomain(domain) ||
    aggregatorDomains.some(
      (aggregator) =>
        domain === aggregator || domain.endsWith(`.${aggregator}`),
    )
  ) {
    return null;
  }
  return domain;
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function failed(
  code: AgentCompanyLookupFailureCode,
  costRecorded = false,
): AgentCompanyLookupResult {
  return Object.freeze({ code, costRecorded, ok: false as const });
}

/**
 * Cuts text to `maximum` UTF-16 units, the way the response schema counts them,
 * and never inside a surrogate pair. Empty text is null.
 */
function clampUnits(
  value: string | null | undefined,
  maximum: number,
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/gu, " ").trim();
  if (trimmed === "") return null;
  let kept = "";
  for (const character of trimmed) {
    if (kept.length + character.length > maximum) break;
    kept += character;
  }
  return kept === "" ? null : kept;
}

/** A value past the schema's range cannot be shown truthfully, so it is dropped. */
function withinRange(value: number | null, maximum: number): number | null {
  return value !== null &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= maximum
    ? value
    : null;
}

function wholeNumber(value: number | null, maximum: number): number | null {
  const bounded = withinRange(value, maximum);
  return bounded !== null && Number.isInteger(bounded) ? bounded : null;
}

/** Waits for the shared gate for at most a few short intervals. */
async function admit(
  dependencies: AgentCompanyLookupDependencies,
  latestWaitEnd: Date,
): Promise<
  | Readonly<{ admissionId: string; outcome: "admitted" }>
  | Readonly<{ outcome: "unavailable" }>
> {
  const sleep = dependencies.sleep ?? defaultSleep;
  const now = dependencies.now ?? (() => new Date());
  for (let attempt = 1; ; attempt += 1) {
    const admission = await dependencies.admission.admitExaCompanyLookup();
    if (admission.outcome === "admitted") return admission;
    if (
      admission.outcome !== "waiting" ||
      attempt >= maximumGateAttempts ||
      admission.retryAfterMs > maximumGateWaitMilliseconds ||
      now().getTime() + admission.retryAfterMs > latestWaitEnd.getTime()
    ) {
      return Object.freeze({ outcome: "unavailable" as const });
    }
    await sleep(admission.retryAfterMs);
  }
}

export async function runAgentCompanyLookup(
  dependencies: AgentCompanyLookupDependencies,
  command: AgentCompanyLookupRequest & Readonly<{ correlationId: string }>,
): Promise<AgentCompanyLookupResult> {
  const parsed = agentCompanyLookupRequestSchema.safeParse({
    numResults: command.numResults,
    query: command.query,
    toolCallId: command.toolCallId,
    turnId: command.turnId,
  });
  if (!parsed.success || !isUuid(command.correlationId)) {
    return failed("unavailable");
  }
  const { numResults, query, toolCallId, turnId } = parsed.data;

  // Age and gender are checked in code and never sent to the provider.
  if (textMentionsProtectedAttribute(query)) {
    return failed("query_protected_attribute");
  }

  const now = dependencies.now ?? (() => new Date());
  // The provider's deadline counts from here, not from after the gate waits, so
  // the whole call stays inside the route's budget.
  const deadline = new Date(
    now().getTime() + agentCompanyLookupBudgetMilliseconds,
  );

  const admission = await admit(
    dependencies,
    new Date(deadline.getTime() - minimumProviderMilliseconds),
  );
  if (admission.outcome !== "admitted") return failed("unavailable");
  if (deadline.getTime() - now().getTime() < minimumProviderMilliseconds) {
    return failed("unavailable");
  }

  // A call the gate admitted and the door refuses is not dispatched.
  const begun = await dependencies.doors.beginAgentCompanyLookup({
    toolCallId,
    turnId,
  });
  if (begun.outcome === "cap_reached") return failed("cap_reached");
  if (begun.outcome !== "admitted") {
    return failed(
      begun.outcome === "already_dispatched" ? "unavailable" : "stale",
    );
  }

  const outcome = await dependencies.lookup.lookup(
    { numResults, query },
    { correlationId: command.correlationId, deadline },
  );

  // The provider has been paid whatever the answer was, so the cost is saved
  // without any check on the turn. A failure to save it is reported, not hidden,
  // and never turns a found answer into a failure.
  let costRecorded = true;
  const cost = outcome.metadata.costMicroUsd;
  if (cost !== null && cost > 0) {
    try {
      const recorded = await dependencies.doors.recordAgentCompanyLookupCost({
        costMicroUsd: Math.min(Math.round(cost), maximumCostMicroUsd),
        toolCallId,
      });
      costRecorded =
        recorded.outcome === "recorded" || recorded.outcome === "unchanged";
    } catch {
      costRecorded = false;
    }
  }

  if (outcome.outcome === "failed") {
    if (outcome.errorCode !== "provider_rate_limited") {
      return failed("unavailable", costRecorded);
    }
    await dependencies.admission.recordExaCompanyLookupCooldown({
      admissionId: admission.admissionId,
      retryAfterMs: Math.min(
        Math.max(
          0,
          Math.round(
            outcome.metadata.retryAfterMs ?? defaultCooldownMilliseconds,
          ),
        ),
        maximumCooldownMilliseconds,
      ),
    });
    return failed("provider_rate_limited", costRecorded);
  }
  if (outcome.outcome === "ambiguous")
    return failed("unavailable", costRecorded);

  const kept: AgentCompanyLookupCompany[] = [];
  const seen = new Set<string>();
  // Rows the adapter could not read count as dropped too.
  let droppedCount = outcome.droppedCount ?? 0;
  for (const row of outcome.value) {
    if (
      row.providerCompanyId === null ||
      row.providerCompanyId.length > sourcingProviderCompanyIdMaximumLength ||
      row.name === null ||
      !isCanonicalWireLiteral(row.name) ||
      seen.has(row.providerCompanyId) ||
      kept.length >= agentCompanyLookupMaximumResults
    ) {
      droppedCount += 1;
      continue;
    }
    seen.add(row.providerCompanyId);
    const description = clampUnits(
      boundSourcingCompanyDescription(row.description),
      maximumDescriptionLength,
    );
    kept.push({
      description,
      domain: providerCompanyDomainOf(row.website),
      foundedYear:
        row.foundedYear !== null &&
        Number.isInteger(row.foundedYear) &&
        row.foundedYear >= 1000 &&
        row.foundedYear <= 3000
          ? row.foundedYear
          : null,
      fundingTotalUsd: withinRange(row.fundingTotalUsd, maximumMoneyUsd),
      headcount: wholeNumber(row.headcount, maximumHeadcount),
      headquarters:
        row.headquarters === null
          ? null
          : {
              city: clampUnits(row.headquarters.city, maximumTextLength),
              country: clampUnits(row.headquarters.country, maximumTextLength),
            },
      latestRound:
        row.latestRound === null
          ? null
          : {
              amountUsd: withinRange(
                row.latestRound.amountUsd,
                maximumMoneyUsd,
              ),
              date: clampUnits(row.latestRound.date, maximumRoundDateLength),
              name: clampUnits(row.latestRound.name, maximumTextLength),
            },
      name: row.name,
      providerCompanyId: row.providerCompanyId,
    });
  }
  return Object.freeze({
    companies: Object.freeze(kept),
    costRecorded,
    droppedCount: Math.min(droppedCount, agentCompanyLookupMaximumResults),
    ok: true as const,
  });
}
