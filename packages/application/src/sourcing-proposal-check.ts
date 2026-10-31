/**
 * The one check a search-provider proposal must pass before a version is
 * written, shared by the adapter's repair round and the turn's final
 * validation so the two cannot drift apart. It is `checkSourcingSpecForSave`'s
 * counterpart for checklist spec v2, which has no pool filters to narrow or
 * compile: its pool is a query plan of natural-language variants, so what is
 * checked instead is the plan's own bounds, that it asks the provider for no
 * age or gender, and what it would cost to run.
 */

import {
  queryPlanMentionsProtectedAttribute,
  sourcingChecklistV2ProtectedAttributeFindings,
  sourcingChatProposalPayloadSchemaV6,
  sourcingChecklistSpecV2Schema,
  sourcingQueryPlanProjectedCostMicroUsd,
  sourcingRunMaximumCostCapMicroUsd,
  type SourcingChatProposalPayloadV6,
  type SourcingChecklistSpecV2,
} from "@provena/contracts";

import {
  everySourcingSpecV2CompanyIdKnown,
  knownSourcingSpecV2CompanyIds,
  knownSourcingSpecV2CompanyNames,
  ungroundedSourcingSpecV2CompanyIds,
  withGroundedSourcingSpecV2Names,
} from "./sourcing-chat-tools.ts";
import {
  maximumFailureDetailCompanyIds,
  zodIssuesToFailureIssues,
  zodIssuesToRepairIssues,
} from "./sourcing-spec-check.ts";
import type {
  SourcingChatRepairIssue,
  SourcingChatTurnFailureDetail,
} from "./sourcing-chat-turn.ts";

export type SourcingProposalCheck =
  | Readonly<{
      /** The proposal with its spec re-grounded: every lookup-grounded
       * company's display value is the lookup's own name. */
      groundedProposal: SourcingChatProposalPayloadV6;
      ok: true;
    }>
  | Readonly<{
      detail: SourcingChatTurnFailureDetail;
      ok: false;
      repairIssues: readonly SourcingChatRepairIssue[];
    }>;

function refusal(
  detail: SourcingChatTurnFailureDetail,
  repairIssues: readonly SourcingChatRepairIssue[],
): SourcingProposalCheck {
  return Object.freeze({
    detail: Object.freeze(detail),
    ok: false,
    repairIssues: Object.freeze(repairIssues),
  });
}

/**
 * Every check a non-null proposal must pass, in the order the turn applies
 * them: the payload's own schema (text, additions and checklist spec v2),
 * company grounding against this turn's lookups and the spec the turn stands
 * on, the re-grounded schema, then the query plan's protected-attribute rule
 * and cost. Pure.
 */
export function checkSourcingProposalForSave(
  rawProposal: unknown,
  context: Readonly<{
    baseSpec: SourcingChecklistSpecV2 | null;
    grounded: ReadonlyMap<string, string>;
    /** Micro-USD the plan may project at most; the run cap's own ceiling
     * unless a caller holds a tighter one. */
    maximumCostMicroUsd?: number;
  }>,
): SourcingProposalCheck {
  const { baseSpec, grounded } = context;
  const maximumCostMicroUsd =
    context.maximumCostMicroUsd ?? sourcingRunMaximumCostCapMicroUsd;

  const parsed = sourcingChatProposalPayloadSchemaV6.safeParse(rawProposal);
  if (!parsed.success) {
    return refusal(
      {
        issues: zodIssuesToFailureIssues(parsed.error.issues),
        reason: "proposal_schema_invalid",
      },
      zodIssuesToRepairIssues(parsed.error.issues),
    );
  }

  // A company the persona already names keeps the name it has there; a lookup
  // of this turn overrides it with its own canonical name.
  const names = new Map([
    ...knownSourcingSpecV2CompanyNames(baseSpec),
    ...grounded,
  ]);
  const known = new Set([
    ...knownSourcingSpecV2CompanyIds(baseSpec),
    ...grounded.keys(),
  ]);
  if (!everySourcingSpecV2CompanyIdKnown(parsed.data.spec, known)) {
    const companyIds = ungroundedSourcingSpecV2CompanyIds(
      parsed.data.spec,
      known,
    );
    return refusal({ companyIds, reason: "proposal_company_ungrounded" }, [
      {
        code: "company_ungrounded",
        message: `Company ids ${companyIds.slice(0, maximumFailureDetailCompanyIds).join(", ")} were not returned by a company_lookup in this turn and are not in the current persona. Remove them and describe the company in a judgement criterion, or look them up first.`,
        path: "proposal.spec",
      },
    ]);
  }

  // Two distinct ids can share one canonical name, so the rewritten spec is
  // re-validated rather than trusted to still hold the uniqueness rules the
  // model's own text satisfied.
  const regrounded = sourcingChecklistSpecV2Schema.safeParse(
    withGroundedSourcingSpecV2Names(parsed.data.spec, names),
  );
  if (!regrounded.success) {
    return refusal(
      {
        issues: zodIssuesToFailureIssues(regrounded.error.issues),
        reason: "proposal_regrounded_invalid",
      },
      zodIssuesToRepairIssues(regrounded.error.issues),
    );
  }

  if (queryPlanMentionsProtectedAttribute(regrounded.data.queryPlan)) {
    return refusal({ reason: "query_plan_protected_attribute" }, [
      {
        code: "query_plan_protected_attribute",
        message:
          "A query variant asks the search provider for an age or a gender, which is never sent to it. Remove that wording from every variant; keep the criterion as a requirement the Member asked for.",
        path: "proposal.spec.queryPlan",
      },
    ]);
  }

  const protectedFindings = sourcingChecklistV2ProtectedAttributeFindings(
    regrounded.data,
  );
  if (protectedFindings.length > 0) {
    return refusal(
      {
        issues: protectedFindings.map((finding) =>
          Object.freeze({ code: finding.reason, path: finding.path }),
        ),
        reason: "spec_protected_attribute",
      },
      protectedFindings.map((finding) => ({
        code: finding.reason,
        message:
          finding.reason === "protected_predicate"
            ? "An age or a gender condition is written only when the Member asked for it, as a requirement with origin member. Remove it, or set the origin to member if the Member's own message asked for it."
            : "This text asks for an age or a gender. Remove that wording; this search does not do it unless the Member asked for it as a requirement.",
        path: `proposal.spec.${finding.path}`,
      })),
    );
  }

  if (
    sourcingQueryPlanProjectedCostMicroUsd(regrounded.data.queryPlan) >
    maximumCostMicroUsd
  ) {
    return refusal({ reason: "query_plan_over_cost_cap" }, [
      {
        code: "query_plan_over_cost_cap",
        message:
          "The query plan would cost more to run than a search may spend. Use fewer variants or fewer results per variant.",
        path: "proposal.spec.queryPlan",
      },
    ]);
  }

  return Object.freeze({
    groundedProposal: Object.freeze({
      ...parsed.data,
      spec: regrounded.data,
    }),
    ok: true,
  });
}
