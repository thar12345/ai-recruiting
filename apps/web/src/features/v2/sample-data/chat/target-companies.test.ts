// @vitest-environment node

import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { opennessOf } from "@/features/v2/database/database-model";
import { sampleDatabase } from "@/features/v2/sample-data/database";
import { sampleSourcingByRole } from "@/features/v2/sample-data/sourcing";

import {
  targetCompaniesProductEngineerSample,
  targetCompaniesProposals,
  targetCompaniesSample,
  targetCompaniesTurns,
} from "./target-companies";

const samples = [
  { roleId: "fe", sample: targetCompaniesSample },
  { roleId: "pe", sample: targetCompaniesProductEngineerSample },
] as const;

describe("the target companies sample", () => {
  it.each(samples)(
    "lists the $roleId targets of Sourcing in its order, with its sources and reasons",
    ({ roleId, sample }) => {
      const targets = sampleSourcingByRole[roleId].targets;

      expect(sample.roleId).toBe(roleId);
      expect(
        sample.companies.map(({ name, source, why }) => ({
          name,
          source,
          why,
        })),
      ).toEqual(
        targets.map(({ company, source, reason }) => ({
          name: company,
          source,
          why: reason,
        })),
      );
      expect(
        sample.companies.map((company) =>
          company.state === "ranked" ? company.rank : null,
        ),
      ).toEqual(targets.map(({ rank }) => rank));
    },
  );

  it.each(samples)(
    "shows the $roleId openness the Database screen derives",
    ({ sample }) => {
      for (const company of sample.companies) {
        const tracked = sampleDatabase.companies.find(
          ({ name }) => name === company.name,
        );

        expect(tracked, company.name).toBeDefined();
        expect(company.openness, company.name).toBe(
          opennessOf(
            tracked as (typeof sampleDatabase.companies)[number],
            sampleDatabase.signals,
          ),
        );
      }
    },
  );

  it("shows the dropped company last in the Founding Engineer list only", () => {
    expect(targetCompaniesSample.companies.at(-1)).toMatchObject({
      name: "Juniper Health",
      state: "dropped",
    });
    expect(
      targetCompaniesProductEngineerSample.companies.every(
        ({ state }) => state === "ranked",
      ),
    ).toBe(true);
  });

  it("opens no proposal", () => {
    expect(targetCompaniesProposals).toEqual([]);
  });
});

describe("the target companies turns", () => {
  it("keeps the turn ids and first example the foundation shipped", () => {
    expect(targetCompaniesTurns.map(({ id }) => id)).toEqual([
      "target-companies.fe",
      "target-companies.product-engineer",
    ]);
    expect(targetCompaniesTurns[0]?.examples[0]).toBe(
      "Which companies are we targeting for this role?",
    );
  });

  it("routes every example to its own turn", () => {
    for (const turn of targetCompaniesTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("routes free phrasing by the role it names", () => {
    expect(matchV2ChatTurn("Where is sourcing looking?")?.id).toBe(
      "target-companies.fe",
    );
    expect(matchV2ChatTurn("Show me the target companies")?.id).toBe(
      "target-companies.fe",
    );
    expect(
      matchV2ChatTurn("Show me the target companies for Product Engineer")?.id,
    ).toBe("target-companies.product-engineer");
    expect(
      matchV2ChatTurn(
        "For Product Engineer, which companies are we targeting right now?",
        { companyId: "string", roleId: "fe" },
      )?.id,
    ).toBe("target-companies.product-engineer");
  });

  it("does not claim the result list or company prompts", () => {
    expect(
      matchV2ChatTurn("Which tracked companies picked up new signals?")?.id,
    ).toBe("result-list.talent-updates");
    expect(matchV2ChatTurn("Tell me about String")?.id).toBe(
      "company-card.string",
    );
  });

  it("answers with the part, a Sourcing link and no follow-ups", () => {
    for (const { reply, focus } of targetCompaniesTurns) {
      expect(reply.checked).toEqual(["Sourcing › Target companies"]);
      expect(reply.parts.map(({ kind }) => kind)).toEqual(["target-companies"]);
      expect(reply.openIn).toEqual([
        { screen: "sourcing", ...focus, view: "targets" },
      ]);
      expect(reply.followUps).toEqual([]);
    }
  });
});
