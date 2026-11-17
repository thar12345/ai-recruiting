import {
  searchActiveRoleCompanies,
  type CreateAgentProposedActionResult,
  type SearchActiveRoleCompaniesResult,
} from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import {
  normalizeCompanyWebsiteDomain,
  normalizeRoleCompanySelection,
  type RoleCompanySelectionValidationError,
} from "@provena/domain";
import { z } from "zod";

import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";

const maximumNameLength = 200;
const maximumDomainInputLength = 2_048;
/** The most companies the door's own search returns; a name match is among them. */
const duplicateCheckLimit = 50;

const invalid = { code: "invalid_input", status: "refused" } as const;

const validationFailures = {
  invalid_role_company_name: invalid,
  invalid_role_company_primary_domain: invalid,
  invalid_role_company_selection: invalid,
  invalid_role_company_training_use: invalid,
  role_company_name_required: invalid,
} as const satisfies Record<
  RoleCompanySelectionValidationError["code"],
  ToolFailure
>;

const searchFailures = {
  role_company_search_invalid_query: invalid,
  roles_dashboard_forbidden: { code: "actor_forbidden", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<SearchActiveRoleCompaniesResult>,
  ToolFailure
>;

const createFailures = {
  actor_forbidden: { code: "actor_forbidden", status: "refused" },
  idempotency_conflict: { code: "idempotency_conflict", status: "refused" },
  invalid_request: invalid,
  not_found: { code: "not_found", status: "refused" },
  stale: { retryable: false, status: "unavailable" },
} as const satisfies Record<
  Exclude<CreateAgentProposedActionResult["outcome"], "created" | "replayed">,
  ToolFailure
>;

const input = z.strictObject({
  name: z.string().max(maximumNameLength),
  /** A host or a web address; null when the Member gave none and none was found. */
  primaryDomain: z.string().max(maximumDomainInputLength).nullable(),
  /** What the Member said the client's agreement allows; never assumed. */
  trainingUse: z.enum(["allowed", "denied"]),
});

const output = toolResultDataSchemas.company_create_proposal;

const modelOutput = z.strictObject({
  proposalId: z.guid(),
  status: z.literal("proposed"),
});

/**
 * The name as the Company door compares it: Unicode compatibility form, runs of
 * white space collapsed, trimmed, lower case. The door still has the last word.
 */
function nameIdentity(name: string): string {
  return name.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
}

/**
 * Proposes a new client Company. No door archives a Company or changes its name
 * or domain, and the domain steers paid Company Brain research, so the tool only
 * proposes: the Company is written, and its research starts, when the Member
 * confirms the card, through the confirmation subpath no tool reaches. The
 * training-use answer is the Member's statement about the client's agreement
 * and is never defaulted. The executor writes through the same door as the
 * New company dialog, so both paths share every rule of that door.
 */
export const companiesCreate = defineAgentTool({
  description:
    "Propose a new client Company: name, domain (null if unknown), training use the client allows. Nothing is created until the Member confirms the card: say you proposed it, never that it exists.",
  gates: [],
  input,
  modelOutput,
  name: "companies_create",
  output,
  personalData: "none",
  resultKind: "company_create_proposal",
  run: async (ctx, request) => {
    // A blank domain is none; anything else must reduce to a bare host, so a
    // value the Member could not have meant is refused rather than dropped.
    const domainInput = request.primaryDomain?.trim() ?? "";
    const domain =
      domainInput === "" ? null : normalizeCompanyWebsiteDomain(domainInput);
    if (domainInput !== "" && domain === null) {
      return {
        code: "invalid_input",
        reason: "invalid_role_company_primary_domain",
        status: "refused",
      };
    }
    const selection = normalizeRoleCompanySelection({
      kind: "new",
      name: request.name,
      primaryDomain: domain,
      trainingUse: request.trainingUse,
    });
    if (!selection.ok) {
      return failureResult(validationFailures, selection.error.code);
    }
    if (selection.value.kind !== "new") {
      return failureResult(
        validationFailures,
        "invalid_role_company_selection",
      );
    }
    const { name, primaryDomain, trainingUse } = selection.value;

    const found = await searchActiveRoleCompanies(ctx.ports, {
      ...ctx.actor,
      limit: duplicateCheckLimit,
      query: name,
    });
    if (!found.ok) return failureResult(searchFailures, found.error.code);
    if (
      found.companies.some(
        (company) => nameIdentity(company.name) === nameIdentity(name),
      )
    ) {
      return {
        code: "state_conflict",
        reason: "company_already_exists",
        status: "refused",
      };
    }

    const created = await ctx.proposals.create({
      bindings: [],
      display: { name, primaryDomain, trainingUse },
      payload: { name, primaryDomain, trainingUse },
      tier: "hard_to_undo",
    });
    if (created.outcome !== "created" && created.outcome !== "replayed") {
      return failureResult(createFailures, created.outcome);
    }
    return {
      data: {
        expiresAt: created.expiresAt.toISOString(),
        name,
        primaryDomain,
        proposalId: created.proposalId,
        trainingUse,
      },
      proposalId: created.proposalId,
      status: "proposed",
    };
  },
  scope: "none",
  tier: "hard_to_undo",
  toModel: (data) => ({ proposalId: data.proposalId, status: "proposed" }),
  version: 1,
});
