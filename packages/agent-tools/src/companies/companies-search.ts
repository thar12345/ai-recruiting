import {
  searchActiveRoleCompanies,
  type SearchActiveRoleCompaniesResult,
} from "@provena/application";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";

const failures = {
  role_company_search_invalid_query: {
    code: "invalid_input",
    status: "refused",
  },
  roles_dashboard_forbidden: { code: "actor_forbidden", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<SearchActiveRoleCompaniesResult>,
  ToolFailure
>;

const maximumResults = 10;

const input = z.strictObject({
  limit: z.int().min(1).max(maximumResults),
  query: z.string().max(200),
});

const output = z.strictObject({
  companies: z.array(
    z.strictObject({
      companyId: z.guid(),
      logoVersion: z.string().nullable(),
      name: z.string(),
      primaryDomain: z.string().nullable(),
      slug: z.string(),
    }),
  ),
});

const modelOutput = z.strictObject({
  companies: z
    .array(
      z.strictObject({
        companyId: z.guid(),
        name: z.string().max(80),
        slug: z.string().max(80),
      }),
    )
    .max(maximumResults),
});

export const companiesSearch = defineAgentTool({
  description:
    "Search the Companies by name and return up to `limit` matches, each with its id, name and slug. An empty query lists Companies alphabetically. Use the returned companyId with companies_get or roles_list.",
  gates: [],
  input,
  modelOutput,
  name: "companies_search",
  output,
  personalData: "none",
  resultKind: "company_list",
  run: async (ctx, request) => {
    const result = await searchActiveRoleCompanies(ctx.ports, {
      ...ctx.actor,
      limit: request.limit,
      query: request.query,
    });
    if (!result.ok) return failureResult(failures, result.error.code);
    return {
      data: {
        companies: result.companies.map((company) => ({
          companyId: company.companyId,
          logoVersion: company.logoVersion,
          name: company.name,
          primaryDomain: company.primaryDomain,
          slug: company.slug,
        })),
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "none",
  tier: "read",
  toModel: (data) => ({
    companies: data.companies.slice(0, maximumResults).map((company) => ({
      companyId: company.companyId,
      name: boundedText(company.name),
      slug: boundedText(company.slug),
    })),
  }),
  version: 1,
});
