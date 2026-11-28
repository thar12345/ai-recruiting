// @vitest-environment node

import { describe, expect, it } from "vitest";

import { opennessOf } from "@/features/v2/database/database-model";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { talentCompanySchema } from "@/features/v2/chat/parts/talent-company/schema";
import { sampleDatabase } from "@/features/v2/sample-data/database";

import {
  talentCompanyProposals,
  talentCompanySample,
  talentCompanySamples,
  talentCompanyTurns,
} from "./talent-company";

describe("the talent-company sample data", () => {
  it("has every sample parse", () => {
    for (const data of Object.values(talentCompanySamples)) {
      expect(talentCompanySchema.safeParse(data).success, data.name).toBe(true);
    }
    expect(talentCompanySample).toBe(talentCompanySamples.quillpay);
  });

  it("agrees with the Database screen on openness and headcount", () => {
    for (const data of Object.values(talentCompanySamples)) {
      const company = sampleDatabase.companies.find(
        ({ name }) => name === data.name,
      );

      expect(company, data.name).toBeDefined();
      if (company === undefined) continue;
      expect(data.headcountSeries.map(({ headcount }) => headcount)).toEqual(
        company.headcountSeries,
      );
      if (data.status === "tracked") {
        expect(data.openness, data.name).toBe(
          opennessOf(company, sampleDatabase.signals),
        );
      } else {
        expect(company.trackingStatus).toBe("dormant");
      }
    }
  });

  it("gives Tessellate one signal that has already faded", () => {
    const { tessellate } = talentCompanySamples;

    expect(tessellate.status).toBe("tracked");
    if (tessellate.status !== "tracked") return;
    expect(
      tessellate.signals.filter(({ fadesAt }) => fadesAt === tessellate.asOf),
    ).toHaveLength(1);
  });

  it("gives Otterly a dormant record", () => {
    expect(talentCompanySamples.otterly.status).toBe("dormant");
  });

  it("routes every example and a looser phrasing to its own turn", () => {
    for (const turn of talentCompanyTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
    expect(matchV2ChatTurn("Any signals for Quillpay?")?.id).toBe(
      "talent-company.quillpay",
    );
    expect(matchV2ChatTurn("Tell me about Otterly's headcount")?.id).toBe(
      "talent-company.otterly",
    );
  });

  it("keeps the turn id the foundation shipped", () => {
    expect(talentCompanyTurns.map(({ id }) => id)).toContain(
      "talent-company.ledgerline",
    );
    expect(matchV2ChatTurn("What are the signals at Ledgerline?")?.id).toBe(
      "talent-company.ledgerline",
    );
  });

  it("shows one talent-company part and a Database link in every reply", () => {
    for (const { reply } of talentCompanyTurns) {
      expect(reply.parts.map(({ kind }) => kind)).toEqual(["talent-company"]);
      expect(reply.openIn).toEqual([{ screen: "database" }]);
      expect(reply.text).toBe("");
    }
  });

  it("proposes nothing, since the card has no action", () => {
    expect(talentCompanyProposals).toEqual([]);
  });
});
