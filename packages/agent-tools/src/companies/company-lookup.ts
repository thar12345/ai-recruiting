import {
  companyLookupToolArgumentsSchema,
  textMentionsProtectedAttribute,
  toolResultDataSchemas,
  type AgentCompanyLookupFailureCode,
} from "@provena/contracts";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import { cutToJsonBytes, jsonByteLength } from "../model-text.ts";
import type { ToolFailure } from "../outcome-map.ts";
import { defineAgentTool, modelOutputByteLimit } from "../runner.ts";

const input = companyLookupToolArgumentsSchema;
const output = toolResultDataSchemas.company_lookup_results;

const failures = {
  cap_reached: { code: "limit_reached", status: "refused" },
  provider_rate_limited: { retryable: true, status: "unavailable" },
  query_protected_attribute: { code: "invalid_input", status: "refused" },
  stale: { retryable: false, status: "unavailable" },
  unavailable: { retryable: true, status: "unavailable" },
} as const satisfies Record<AgentCompanyLookupFailureCode, ToolFailure>;

const modelCompany = z.strictObject({
  description: z.string().nullable(),
  domain: z.string().nullable(),
  foundedYear: z.int().nullable(),
  headcount: z.int().nullable(),
  headquarters: z.string().nullable(),
  latestRound: z.string().nullable(),
  name: z.string(),
  providerCompanyId: z.string(),
});

const modelOutput = z.strictObject({
  companies: z.array(modelCompany).max(10),
  droppedCount: z.int().min(0),
  truncated: z.boolean(),
});
type ModelOutput = z.infer<typeof modelOutput>;
type Company = z.infer<typeof output>["companies"][number];

function modelCompanyOf(company: Company, descriptionBytes: number) {
  const place = [company.headquarters?.city, company.headquarters?.country]
    .filter((part): part is string => part !== null && part !== undefined)
    .join(", ");
  return {
    description:
      descriptionBytes === 0 || company.description === null
        ? null
        : cutToJsonBytes(company.description, descriptionBytes),
    domain: company.domain ?? null,
    foundedYear: company.foundedYear,
    headcount: company.headcount,
    headquarters: place === "" ? null : boundedText(place, 40),
    latestRound:
      company.latestRound?.name == null
        ? null
        : boundedText(company.latestRound.name, 30),
    // The brief keeps the lookup's own name, so the model needs only enough of
    // it to tell the companies apart.
    name: boundedText(company.name, 60),
    providerCompanyId: company.providerCompanyId,
  };
}

/** Descriptions are cut, then dropped, until the whole answer fits the projection. */
function toModel(data: z.infer<typeof output>): ModelOutput {
  for (const descriptionBytes of [140, 80, 0]) {
    const candidate: ModelOutput = {
      companies: data.companies.map((company) =>
        modelCompanyOf(company, descriptionBytes),
      ),
      droppedCount: data.droppedCount,
      truncated: data.companies.some(
        (company) =>
          company.description !== null &&
          (descriptionBytes === 0 ||
            jsonByteLength(company.description) > descriptionBytes),
      ),
    };
    if (jsonByteLength(candidate) <= modelOutputByteLimit - 64)
      return candidate;
  }
  return {
    companies: data.companies
      .slice(0, 8)
      .map((company) => modelCompanyOf(company, 0)),
    droppedCount: data.droppedCount,
    truncated: true,
  };
}

/**
 * Searches companies on the web through the workflows app and returns the
 * provider's id, name and, when the result names the company's own site, its
 * domain, which is what a Company created from the chat may take as its own.
 * The provider's id and name are the only companies a search brief may name.
 * It acts freely and its cost is recorded against the call: at most ten
 * lookups reach the provider in a turn, and a call is never sent twice.
 *
 * It has no gate, so it is offered whatever the `exa_search` flag says, which
 * covers only paid people search. The workflows route answers `unavailable`
 * without a database call or any spend when the workers have no `EXA_API_KEY`,
 * and that key is the only switch.
 */
export const companyLookup = defineAgentTool({
  description:
    "Search companies on the web (companies_search finds only client Companies). Returns providerCompanyId and name; only these ids can go in a brief. Describe the kind of company, never an age or gender. At most 10 per turn; never repeat one.",
  gates: [],
  input,
  modelOutput,
  name: "company_lookup",
  output,
  personalData: "none",
  resultKind: "company_lookup_results",
  run: async (ctx, request) => {
    if (textMentionsProtectedAttribute(request.query)) {
      return {
        code: "invalid_input",
        reason: "query_protected_attribute",
        status: "refused",
      };
    }
    const answer = await ctx.providers.companyLookup.lookup({
      numResults: request.numResults,
      query: request.query,
    });
    if (answer.outcome === "found") {
      return {
        data: {
          companies: answer.companies,
          droppedCount: answer.droppedCount,
          query: request.query,
        },
        replayed: false,
        status: "ok",
      };
    }
    const failure = failures[answer.code];
    return failure.status === "refused"
      ? { code: failure.code, reason: answer.code, status: "refused" }
      : {
          reason: answer.code,
          retryable: failure.retryable,
          status: "unavailable",
        };
  },
  scope: "none",
  tier: "ai_work",
  toModel,
  version: 2,
});
