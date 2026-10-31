import { describe, expect, it } from "vitest";

import { checkSourcingProposalForSave } from "../src/sourcing-proposal-check.ts";
import { sourcingChecklistSpecV2Schema } from "@provena/contracts";
import {
  employerRule,
  predicate,
  proposalPayload,
  requirement,
  specV2,
} from "./sourcing-chat-v6-fixtures.ts";

const grounded = new Map([["synthetic-company-1", "Northwind Synthetic 1"]]);

const withEmployer = (
  ids: readonly string[],
  names: readonly string[],
  extra: Record<string, unknown> = {},
) =>
  specV2({
    requirements: [requirement("worked-at", employerRule(ids, names))],
    ...extra,
  });

describe("checkSourcingProposalForSave", () => {
  it("accepts a v2 spec whose companies a lookup grounded this turn", () => {
    const result = checkSourcingProposalForSave(
      proposalPayload(
        withEmployer(["synthetic-company-1"], ["a guess at the name"]),
      ),
      { baseSpec: null, grounded },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const rule = result.groundedProposal.spec.requirements[0]!.rule;
    expect(rule).toMatchObject({
      companyIds: ["synthetic-company-1"],
      values: ["Northwind Synthetic 1"],
    });
  });

  it("names an ungrounded company id and offers a repair", () => {
    const result = checkSourcingProposalForSave(
      proposalPayload(withEmployer(["made-up-id"], ["Made Up Co"])),
      { baseSpec: null, grounded },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail).toEqual({
      companyIds: ["made-up-id"],
      reason: "proposal_company_ungrounded",
    });
    expect(result.repairIssues[0]?.message).toContain("made-up-id");
  });

  it("lets a company already in the spec the turn stands on carry over", () => {
    const base = sourcingChecklistSpecV2Schema.parse(
      withEmployer(["carried-id"], ["Carried Co"]),
    );
    const result = checkSourcingProposalForSave(
      proposalPayload(withEmployer(["carried-id"], ["Carried Co"])),
      { baseSpec: base, grounded: new Map() },
    );
    expect(result.ok).toBe(true);
  });

  it("refuses a payload that is not a v2 proposal", () => {
    const result = checkSourcingProposalForSave(
      proposalPayload(specV2({ schemaVersion: 1 })),
      { baseSpec: null, grounded },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail.reason).toBe("proposal_schema_invalid");
  });

  it("refuses an addition that passes the end of the text", () => {
    const result = checkSourcingProposalForSave(
      proposalPayload(specV2(), { additions: [{ end: 9_999, start: 0 }] }),
      { baseSpec: null, grounded },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail.reason).toBe("proposal_schema_invalid");
  });

  it("refuses twenty-six variants as a schema failure", () => {
    const variants = Array.from({ length: 26 }, (_, index) => ({
      numResults: 10,
      query: `account executive variant ${String(index)}`,
    }));
    const result = checkSourcingProposalForSave(
      proposalPayload(specV2({ queryPlan: { schemaVersion: 1, variants } })),
      { baseSpec: null, grounded },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail.reason).toBe("proposal_schema_invalid");
  });

  it.each(["under 28", "young engineers", "women in sales"])(
    "refuses a variant that asks the provider for a protected attribute: %s",
    (words) => {
      const result = checkSourcingProposalForSave(
        proposalPayload(
          specV2({
            queryPlan: {
              schemaVersion: 1,
              variants: [
                { numResults: 100, query: `sales development reps ${words}` },
              ],
            },
          }),
        ),
        { baseSpec: null, grounded },
      );
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.detail).toEqual({
        reason: "query_plan_protected_attribute",
      });
    },
  );

  it("accepts an age requirement the Member asked for when no variant mentions age", () => {
    const result = checkSourcingProposalForSave(
      proposalPayload(
        specV2({
          requirements: [
            requirement(
              "estimated-age",
              predicate("estimated_age", { max: 27 }),
              "member",
            ),
          ],
        }),
      ),
      { baseSpec: null, grounded },
    );
    expect(result.ok).toBe(true);
  });

  it("refuses a plan projected above the cost ceiling it is given", () => {
    // 25 variants of 100 results project to $2.425 -- inside the run cap's own
    // $10 ceiling, so a tighter ceiling is the only way to reach this refusal.
    const variants = Array.from({ length: 25 }, (_, index) => ({
      numResults: 100,
      query: `account executive in synthetic city variant ${String(index)}`,
    }));
    const spec = specV2({ queryPlan: { schemaVersion: 1, variants } });
    expect(
      checkSourcingProposalForSave(proposalPayload(spec), {
        baseSpec: null,
        grounded,
      }).ok,
    ).toBe(true);
    const result = checkSourcingProposalForSave(proposalPayload(spec), {
      baseSpec: null,
      grounded,
      maximumCostMicroUsd: 2_000_000,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail).toEqual({ reason: "query_plan_over_cost_cap" });
  });

  it("refuses a preference whose two companies share one canonical name", () => {
    const result = checkSourcingProposalForSave(
      proposalPayload(
        specV2({
          ranking: [
            {
              companyIds: ["synthetic-company-1", "synthetic-company-2"],
              kind: "signal",
              max: null,
              min: null,
              signal: "company_set",
              text: null,
              values: ["First Name", "Second Name"],
              weight: "medium",
            },
          ],
        }),
      ),
      {
        baseSpec: null,
        grounded: new Map([
          ["synthetic-company-1", "Same Name"],
          ["synthetic-company-2", "Same Name"],
        ]),
      },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail.reason).toBe("proposal_regrounded_invalid");
  });
});
