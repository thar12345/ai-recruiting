import "server-only";

import { z } from "zod";

import type {
  RoleTalentSampleCallContext,
  RoleTalentSampleOutcome,
  RoleTalentSampleProviderPort,
  RoleTalentSampleRequest,
} from "@provena/application";
import {
  sourcingFunctionVocabulary,
  sourcingSeniorityVocabulary,
} from "@provena/contracts";
import {
  partialDateDayBounds,
  roleTalentStudyJobsMaximum,
  type PartialCalendarDate,
  type RoleTalentSampleJob,
  type RoleTalentSampleProfile,
} from "@provena/domain";

import {
  createCrustBoundedSearch,
  type CrustProfessionalSearchOptions,
} from "./professional-search.ts";
import type {
  ProfessionalSearchContractResult,
  ProfessionalSearchErrorCode,
  ProfessionalSearchOutcome,
} from "./professional-search-contract.ts";

/**
 * PRO-760. The three fields a role study asks the provider for: the people's current and past jobs and the
 * title the provider normalised. No name, identifier, link, photo, headline, location or school is asked
 * for, so none is sent back, and the adapter reads nothing else from a row.
 */
export const roleTalentSampleProjection = Object.freeze([
  "experience.employment_details.current",
  "experience.employment_details.past",
  "basic_profile.normalized_title",
] as const);

const companyPath = "experience.employment_details.current.company_id";
const functionPath = "experience.employment_details.current.function_category";
const seniorityPath = "experience.employment_details.current.seniority_level";

const companyLeaf = z
  .object({
    field: z.literal(companyPath),
    type: z.literal("in"),
    value: z
      .array(z.number().int().positive().safe())
      .min(1)
      .max(50)
      .refine((ids) => new Set(ids).size === ids.length, "distinct ids"),
  })
  .strict();
const functionLeaf = z
  .object({
    field: z.literal(functionPath),
    type: z.literal("="),
    value: z.enum(sourcingFunctionVocabulary),
  })
  .strict();
const seniorityLeaf = z
  .object({
    field: z.literal(seniorityPath),
    type: z.literal("="),
    value: z.enum(sourcingSeniorityVocabulary),
  })
  .strict();
const seniorityNode = z.union([
  seniorityLeaf,
  z
    .object({
      conditions: z.array(seniorityLeaf).min(2).max(10),
      op: z.literal("or"),
    })
    .strict(),
]);

/**
 * The request this adapter sends, closed: exactly the three filters, the three fields, one page of at most
 * 500 sorted freshest profile first, and no cursor. The provider's `current.*` filters do not correlate
 * across a person's current jobs, so the domain checks the match again on each row.
 */
export const roleTalentSampleRequestSchema = z
  .object({
    fields: z.tuple([
      z.literal(roleTalentSampleProjection[0]),
      z.literal(roleTalentSampleProjection[1]),
      z.literal(roleTalentSampleProjection[2]),
    ]),
    filters: z
      .object({
        conditions: z.tuple([companyLeaf, functionLeaf, seniorityNode]),
        op: z.literal("and"),
      })
      .strict(),
    limit: z.number().int().min(1).max(500),
    sorts: z.tuple([
      z
        .object({
          field: z.literal("metadata.updated_at"),
          order: z.literal("desc"),
        })
        .strict(),
      z
        .object({
          field: z.literal("crustdata_person_id"),
          order: z.literal("asc"),
        })
        .strict(),
    ]),
  })
  .strict();

type RoleTalentSampleWire = z.output<typeof roleTalentSampleRequestSchema>;

/** The body a request becomes. The port takes no filter, field, sort or cursor of its own. */
export function buildRoleTalentSampleBody(
  request: RoleTalentSampleRequest,
): unknown {
  const ids = request.crustCompanyIds.map(Number);
  const seniorities = request.seniorityLabels.map((label) => ({
    field: seniorityPath,
    type: "=",
    value: label,
  }));
  return {
    fields: [...roleTalentSampleProjection],
    filters: {
      conditions: [
        { field: companyPath, type: "in", value: ids },
        { field: functionPath, type: "=", value: request.functionLabel },
        seniorities.length === 1
          ? seniorities[0]
          : { conditions: seniorities, op: "or" },
      ],
      op: "and",
    },
    limit: request.limit,
    sorts: [
      { field: "metadata.updated_at", order: "desc" },
      { field: "crustdata_person_id", order: "asc" },
    ],
  };
}

export function parseRoleTalentSampleRequest(
  input: unknown,
): ProfessionalSearchContractResult<
  RoleTalentSampleWire & Readonly<{ fields: readonly string[] }>
> {
  const parsed = roleTalentSampleRequestSchema.safeParse(input);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { errorCode: "provider_invalid_request", ok: false };
}

// ---------------------------------------------------------------------------
// What is read from a row
// ---------------------------------------------------------------------------

const nameMaximum = 300;
const titleMaximum = 200;
const labelMaximum = 100;
const idPattern = /^[1-9][0-9]{0,18}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Control characters and a lone surrogate half are never kept: a stored string must survive a JSON
 * document and the database's `jsonb`, which refuses a NUL, and one refused document would lose a paid
 * answer.
 */
const unstorableText = /[\p{Cc}\p{Cs}]/gu;

function readText(value: unknown, maximum: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(unstorableText, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (cleaned === "") return null;
  const characters = Array.from(cleaned);
  return characters.length <= maximum
    ? cleaned
    : characters.slice(0, maximum).join("").trim();
}

function readCompanyId(value: unknown): string | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    idPattern.test(String(value))
    ? String(value)
    : null;
}

/** The provider reports a job's dates at month granularity, always the first of the month. */
function readMonth(value: unknown): PartialCalendarDate | null {
  if (typeof value !== "string") return null;
  const match = /^([1-9]\d{3})-(\d{2})/u.exec(value);
  if (match === null) return null;
  const candidate: PartialCalendarDate = Object.freeze({
    precision: "month" as const,
    value: `${match[1]}-${match[2]}`,
  });
  return partialDateDayBounds(candidate) === null ? null : candidate;
}

function readJobs(value: unknown): readonly RoleTalentSampleJob[] {
  if (!Array.isArray(value)) return Object.freeze([]);
  const jobs: RoleTalentSampleJob[] = [];
  for (const raw of value.slice(0, roleTalentStudyJobsMaximum)) {
    if (!isRecord(raw)) continue;
    jobs.push(
      Object.freeze({
        companyName: readText(raw.name, nameMaximum),
        crustCompanyId: readCompanyId(raw.crustdata_company_id),
        end: readMonth(raw.end_date),
        functionLabel: readText(raw.function_category, labelMaximum),
        seniorityLabel: readText(raw.seniority_level, labelMaximum),
        start: readMonth(raw.start_date),
        title: readText(raw.title, titleMaximum),
      }),
    );
  }
  return Object.freeze(jobs);
}

/** The provider's normalised title, only when it says it is confident of it. */
function readNormalizedTitle(basicProfile: unknown): string | null {
  if (!isRecord(basicProfile) || !isRecord(basicProfile.normalized_title)) {
    return null;
  }
  const normalized = basicProfile.normalized_title;
  return normalized.confident === true
    ? readText(normalized.matched_title, titleMaximum)
    : null;
}

/**
 * One row, reduced to its jobs and its normalised title. Nothing else of the row is read, so no name, id, link
 * or photo a provider sends unasked can reach the counts. A row that is not an object is dropped and counted.
 */
export function readRoleTalentSampleProfiles(
  rows: readonly unknown[],
): Readonly<{
  profiles: readonly RoleTalentSampleProfile[];
  droppedRows: number;
}> {
  const profiles: RoleTalentSampleProfile[] = [];
  let droppedRows = 0;
  for (const row of rows) {
    if (!isRecord(row)) {
      droppedRows += 1;
      continue;
    }
    const experience = isRecord(row.experience) ? row.experience : {};
    const employment = isRecord(experience.employment_details)
      ? experience.employment_details
      : {};
    profiles.push(
      Object.freeze({
        current: readJobs(employment.current),
        normalizedTitle: readNormalizedTitle(row.basic_profile),
        past: readJobs(employment.past),
      }),
    );
  }
  return Object.freeze({
    droppedRows,
    profiles: Object.freeze(profiles),
  });
}

// ---------------------------------------------------------------------------
// The port
// ---------------------------------------------------------------------------

/** Fails closed: nothing is sent, so nothing is charged and the study is released to try again. */
export const unavailableRoleTalentSample: RoleTalentSampleProviderPort =
  Object.freeze({
    sample: async (): Promise<RoleTalentSampleOutcome> =>
      Object.freeze({
        errorCode: "provider_not_configured" as const,
        outcome: "not_sent" as const,
      }),
  });

/**
 * Answers that arrive with a 2xx body Crustdata made but this adapter cannot read. They were charged,
 * whatever the headers say, so the study settles them at the credits reported, else at its reserve.
 */
const chargedCodes: ReadonlySet<ProfessionalSearchErrorCode> = new Set([
  "provider_response_malformed",
  "provider_response_oversized",
  "provider_response_over_cardinality",
]);

export type CrustRoleTalentSampleOptions = CrustProfessionalSearchOptions;

function mapOutcome(
  answer: ProfessionalSearchOutcome,
): RoleTalentSampleOutcome {
  switch (answer.outcome) {
    case "accepted": {
      const read = readRoleTalentSampleProfiles(answer.value.profiles);
      return Object.freeze({
        creditsUsedMilli: answer.metadata.creditsUsedMilli,
        droppedRows: read.droppedRows,
        outcome: "accepted" as const,
        poolEstimate: answer.value.totalCount,
        profiles: read.profiles,
      });
    }
    case "ambiguous":
      return Object.freeze({
        creditsUsedMilli: answer.metadata.creditsUsedMilli,
        errorCode: answer.errorCode,
        outcome: "ambiguous" as const,
      });
    case "failed": {
      if (!answer.dispatched) {
        return Object.freeze({
          errorCode: answer.errorCode,
          outcome: "not_sent" as const,
        });
      }
      if (answer.errorCode === "provider_rate_limited") {
        return Object.freeze({
          errorCode: answer.errorCode,
          outcome: "refused" as const,
          retryAfterMs: answer.metadata.retryAfterMs,
        });
      }
      const credits = answer.metadata.creditsUsedMilli;
      return Object.freeze({
        creditsUsedMilli: chargedCodes.has(answer.errorCode)
          ? credits
          : (credits ?? 0),
        errorCode: answer.errorCode,
        outcome: "failed" as const,
      });
    }
  }
}

/**
 * One page of the people who currently hold a function and seniority at a set of companies, through the
 * bounded `/person/search` transport, read down to jobs and a normalised title. The request is closed here
 * and the answer is read here: the receipt's checksum and private request id are dropped, the profiles stay
 * in memory, and nothing is cached or retried. The caller settles each answer differently, so they are
 * kept apart:
 *
 *   * `accepted`: the profiles, the rows that were not profiles, the provider's total when it reported one
 *     and the credits it reported.
 *   * `not_sent`: the call never left, so nothing was charged.
 *   * `refused`: the provider answered 429 and asked to be left alone for a while.
 *   * `failed`: another error. The credits are the ones reported, else nothing for an error status and
 *     unknown for a body that arrived and could not be read.
 *   * `ambiguous`: a call that may have been charged and whose answer nobody could read.
 */
export function createCrustRoleTalentSample(
  options: CrustRoleTalentSampleOptions,
): RoleTalentSampleProviderPort {
  if (!options.apiKey?.trim()) return unavailableRoleTalentSample;
  const search = createCrustBoundedSearch(
    options,
    parseRoleTalentSampleRequest,
  );
  return Object.freeze({
    async sample(
      request: RoleTalentSampleRequest,
      context: RoleTalentSampleCallContext,
    ): Promise<RoleTalentSampleOutcome> {
      return mapOutcome(
        await search.search(buildRoleTalentSampleBody(request), context),
      );
    },
  });
}
