import { describe, expect, it } from "vitest";

import { checkSourcingProposalForSave } from "../src/sourcing-proposal-check.ts";
import {
  sourcingChecklistSpecV2Schema,
  sourcingRunDefaultCostCapMicroUsd,
} from "@provena/contracts";
import { checkSourcingChatEnvelopeV6 } from "../src/sourcing-chat-turn-v6.ts";
import {
  employerRule,
  envelope,
  predicate,
  proposalPayload,
  requirement,
  specV2,
} from "./sourcing-chat-v6-fixtures.ts";

const grounded = new Map([["synthetic-company-1", "Northwind Synthetic 1"]]);
const maximumCostMicroUsd = sourcingRunDefaultCostCapMicroUsd;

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
      { baseSpec: null, grounded, maximumCostMicroUsd },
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
      { baseSpec: null, grounded, maximumCostMicroUsd },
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
      { baseSpec: base, grounded: new Map(), maximumCostMicroUsd },
    );
    expect(result.ok).toBe(true);
  });

  it("shows a carried-over company under the name the persona gives it, not the model's", () => {
    const base = sourcingChecklistSpecV2Schema.parse(
      withEmployer(["carried-id"], ["Carried Co"]),
    );
    const result = checkSourcingProposalForSave(
      proposalPayload(withEmployer(["carried-id"], ["A guess at the name"])),
      { baseSpec: base, grounded: new Map(), maximumCostMicroUsd },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.groundedProposal.spec.requirements[0]!.rule).toMatchObject({
      values: ["Carried Co"],
    });
  });

  it("lets a lookup of this turn rename a company the persona carries", () => {
    const base = sourcingChecklistSpecV2Schema.parse(
      withEmployer(["synthetic-company-1"], ["Old Name"]),
    );
    const result = checkSourcingProposalForSave(
      proposalPayload(withEmployer(["synthetic-company-1"], ["Old Name"])),
      { baseSpec: base, grounded, maximumCostMicroUsd },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.groundedProposal.spec.requirements[0]!.rule).toMatchObject({
      values: ["Northwind Synthetic 1"],
    });
  });

  it("refuses a payload that is not a v2 proposal", () => {
    const result = checkSourcingProposalForSave(
      proposalPayload(specV2({ schemaVersion: 1 })),
      { baseSpec: null, grounded, maximumCostMicroUsd },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail.reason).toBe("proposal_schema_invalid");
  });

  it("refuses an addition that passes the end of the text", () => {
    const result = checkSourcingProposalForSave(
      proposalPayload(specV2(), { additions: [{ end: 9_999, start: 0 }] }),
      { baseSpec: null, grounded, maximumCostMicroUsd },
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
      { baseSpec: null, grounded, maximumCostMicroUsd },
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
        { baseSpec: null, grounded, maximumCostMicroUsd },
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
      { baseSpec: null, grounded, maximumCostMicroUsd },
    );
    expect(result.ok).toBe(true);
  });

  it.each([
    ["estimated_age", predicate("estimated_age", { max: 27 })],
    ["inferred_gender", predicate("inferred_gender", { value: "female" })],
  ])(
    "refuses an %s requirement the agent wrote without the Member asking",
    (_name, rule) => {
      for (const origin of ["agent", "assumed", "chosen"]) {
        const result = checkSourcingProposalForSave(
          proposalPayload(
            specV2({ requirements: [requirement("protected", rule, origin)] }),
          ),
          { baseSpec: null, grounded, maximumCostMicroUsd },
        );
        expect(result.ok).toBe(false);
        if (result.ok) continue;
        expect(result.detail).toEqual({
          issues: [
            { code: "protected_predicate", path: "requirements[0].rule" },
          ],
          reason: "spec_protected_attribute",
        });
        expect(result.repairIssues[0]?.path).toBe(
          "proposal.spec.requirements[0].rule",
        );
      }
    },
  );

  it("accepts a gender requirement the Member asked for, with the origin member", () => {
    const result = checkSourcingProposalForSave(
      proposalPayload(
        specV2({
          requirements: [
            requirement(
              "inferred-gender",
              predicate("inferred_gender", { value: "female" }),
              "member",
            ),
          ],
        }),
      ),
      { baseSpec: null, grounded, maximumCostMicroUsd },
    );
    expect(result.ok).toBe(true);
  });

  it("refuses a judgement requirement and a preference that ask for an age or a gender", () => {
    const result = checkSourcingProposalForSave(
      proposalPayload(
        specV2({
          ranking: [
            {
              companyIds: null,
              kind: "judgement",
              max: null,
              min: null,
              signal: null,
              text: "Looks too old for the role",
              values: null,
              weight: "low",
            },
          ],
          requirements: [
            requirement(
              "young",
              predicate("judgement", { text: "Is a young founder" }),
            ),
          ],
        }),
      ),
      { baseSpec: null, grounded, maximumCostMicroUsd },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail).toEqual({
      issues: [
        { code: "protected_text", path: "requirements[0].rule.text" },
        { code: "protected_text", path: "ranking[0].text" },
      ],
      reason: "spec_protected_attribute",
    });
  });

  it("does not take seniority or years of experience in judgement text for an age", () => {
    const result = checkSourcingProposalForSave(
      proposalPayload(
        specV2({
          requirements: [
            requirement(
              "experience",
              predicate("judgement", {
                text: "Is a senior seller with 1 to 3 years of experience?",
              }),
            ),
          ],
        }),
      ),
      { baseSpec: null, grounded, maximumCostMicroUsd },
    );
    expect(result.ok).toBe(true);
  });

  it("refuses a plan projected above the cost ceiling it is given", () => {
    // 25 variants of 100 results project to $2.425, inside the default run cap,
    // so a tighter ceiling is the only way to reach this refusal.
    const variants = Array.from({ length: 25 }, (_, index) => ({
      numResults: 100,
      query: `account executive in synthetic city variant ${String(index)}`,
    }));
    const spec = specV2({ queryPlan: { schemaVersion: 1, variants } });
    expect(
      checkSourcingProposalForSave(proposalPayload(spec), {
        baseSpec: null,
        grounded,
        maximumCostMicroUsd,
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
        maximumCostMicroUsd,
      },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.detail.reason).toBe("proposal_regrounded_invalid");
  });
});

describe("checkSourcingChatEnvelopeV6 cost cap", () => {
  const largestPlan = () =>
    specV2({
      queryPlan: {
        schemaVersion: 1,
        variants: Array.from({ length: 25 }, (_, index) => ({
          numResults: 100,
          query: `account executive in synthetic city variant ${String(index)}`,
        })),
      },
    });
  const proposal = () =>
    envelope({ kind: "proposal", proposal: proposalPayload(largestPlan()) });
  const context = (cap: number) => ({
    answeringQuestions: false,
    baseSpec: null,
    grounded,
    maximumCostMicroUsd: cap,
  });

  it("holds the old chat's proposal to the cap it is given, not a looser ceiling", () => {
    const refused = checkSourcingChatEnvelopeV6(
      proposal(),
      context(sourcingRunDefaultCostCapMicroUsd - 500_000),
    );
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.detail).toEqual({ reason: "query_plan_over_cost_cap" });
    expect(
      checkSourcingChatEnvelopeV6(
        proposal(),
        context(sourcingRunDefaultCostCapMicroUsd),
      ).ok,
    ).toBe(true);
  });
});
