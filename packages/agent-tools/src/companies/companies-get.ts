import {
  loadCompanyIdentityById,
  loadCompanyRoles,
} from "@provena/application";
import { roleStatusMatchesDashboardFilter } from "@provena/domain";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import { failureResult } from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import { companyReadFailures } from "./company-read-failures.ts";

const input = z.strictObject({ companyId: z.uuid() });

const roleCounts = z.strictObject({
  active: z.int().min(0),
  archived: z.int().min(0),
  draft: z.int().min(0),
});

const output = z.strictObject({
  companyId: z.guid(),
  logoVersion: z.string().nullable(),
  name: z.string(),
  primaryDomain: z.string().nullable(),
  roleCounts,
  slug: z.string(),
});

const modelOutput = z.strictObject({
  companyId: z.guid(),
  name: z.string().max(80),
  primaryDomain: z.string().max(80).nullable(),
  roleCounts,
  slug: z.string().max(80),
});

export const companiesGet = defineAgentTool({
  description:
    "Get one Company by id: its name, slug, primary domain and how many Roles it has that are active (paused included), draft and archived.",
  gates: [],
  input,
  modelOutput,
  name: "companies_get",
  output,
  personalData: "none",
  resultKind: "company_detail",
  run: async (ctx, request) => {
    const query = { ...ctx.actor, companyId: request.companyId };
    const identity = await loadCompanyIdentityById(ctx.ports, query);
    if (!identity.ok) {
      return failureResult(companyReadFailures, identity.error.code);
    }
    const roles = await loadCompanyRoles(ctx.ports, query);
    if (!roles.ok) return failureResult(companyReadFailures, roles.error.code);
    const countFor = (filter: "active" | "archived" | "draft") =>
      roles.roles.filter((role) =>
        roleStatusMatchesDashboardFilter(role.status, filter),
      ).length;
    return {
      data: {
        companyId: identity.identity.companyId,
        logoVersion: identity.identity.logoVersion,
        name: identity.identity.name,
        primaryDomain: identity.identity.primaryDomain,
        roleCounts: {
          active: countFor("active"),
          archived: countFor("archived"),
          draft: countFor("draft"),
        },
        slug: identity.identity.slug,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "none",
  targets: (request) => ({ companyId: request.companyId, roleId: null }),
  tier: "read",
  toModel: (data) => ({
    companyId: data.companyId,
    name: boundedText(data.name),
    primaryDomain:
      data.primaryDomain === null ? null : boundedText(data.primaryDomain),
    roleCounts: data.roleCounts,
    slug: boundedText(data.slug),
  }),
  version: 1,
});
