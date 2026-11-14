import {
  loadCompanyIdentityById,
  loadCompanyRoles,
} from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import { companyReadFailures } from "../companies/company-read-failures.ts";
import { failureResult } from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";

/** What the picker card shows; a Company with more open Roles is cut here. */
const maximumScreenRows = 50;
const maximumModelRows = 15;
const modelTitleLength = 80;

const input = z.strictObject({});

const output = toolResultDataSchemas.role_choice;

const modelOutput = z.strictObject({
  company: z.strictObject({
    companyId: z.guid(),
    name: z.string().max(modelTitleLength),
  }),
  roles: z
    .array(
      z.strictObject({
        roleId: z.guid(),
        status: output.shape.roles.element.shape.status,
        title: z.string().max(modelTitleLength),
      }),
    )
    .max(maximumModelRows),
  total: z.int().min(0),
  truncated: z.boolean(),
});

/**
 * The Roles a search can belong to: draft, active and paused, the same set the
 * header offers as a focus. Archived Roles are closed and never listed.
 */
export const rolesListOpen = defineAgentTool({
  description:
    "Show the focused Company's open Roles (draft, active or paused) as a picker, so the Member can choose which Role a search belongs to. Call it when the Member asks to source or search and no Role is in focus, then ask which Role. Once the Member picks one, call focus_set with its id.",
  gates: [],
  input,
  modelOutput,
  name: "roles_list_open",
  output,
  personalData: "none",
  resultKind: "role_choice",
  run: async (ctx) => {
    const { companyId } = ctx.scope;
    if (companyId === null) {
      return {
        code: "scope_mismatch",
        reason: "company_focus_required",
        status: "refused",
      };
    }
    const identity = await loadCompanyIdentityById(ctx.ports, {
      ...ctx.actor,
      companyId,
    });
    if (!identity.ok) {
      return failureResult(companyReadFailures, identity.error.code);
    }
    const roles = await loadCompanyRoles(ctx.ports, {
      ...ctx.actor,
      companyId,
    });
    if (!roles.ok) return failureResult(companyReadFailures, roles.error.code);

    const open = roles.roles.filter((role) => role.status !== "archived");
    return {
      data: {
        company: {
          companyId: identity.identity.companyId,
          name: identity.identity.name,
          slug: identity.identity.slug,
        },
        roles: open.slice(0, maximumScreenRows).map((role) => ({
          roleId: role.roleId,
          status: role.status,
          title: role.title,
        })),
        total: open.length,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "company",
  tier: "read",
  toModel: (data) => ({
    company: {
      companyId: data.company.companyId,
      name: boundedText(data.company.name, modelTitleLength),
    },
    roles: data.roles.slice(0, maximumModelRows).map((role) => ({
      roleId: role.roleId,
      status: role.status,
      title: boundedText(role.title, modelTitleLength),
    })),
    total: data.total,
    truncated: data.total > maximumModelRows,
  }),
  version: 1,
});
