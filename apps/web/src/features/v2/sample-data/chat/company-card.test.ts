// @vitest-environment node

import { describe, expect, it } from "vitest";

import { v2ChatPartSchemas } from "@/features/v2/chat/parts/part-schemas";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import {
  sampleActiveRoleCount,
  sampleCompanyCards,
} from "@/features/v2/sample-data/companies";

import {
  companyCardProposals,
  companyCardSample,
  companyCardSettingUpSample,
  companyCardTurns,
} from "./company-card";

describe("the company card sample data", () => {
  it("parses both states", () => {
    expect(
      v2ChatPartSchemas["company-card"].safeParse(companyCardSample).success,
    ).toBe(true);
    expect(
      v2ChatPartSchemas["company-card"].safeParse(companyCardSettingUpSample)
        .success,
    ).toBe(true);
  });

  it("agrees with the Companies screen on role counts and headcount", () => {
    const string = sampleCompanyCards.find(({ key }) => key === "string");

    expect(companyCardSample.roleCount).toBe(sampleActiveRoleCount("string"));
    expect(companyCardSettingUpSample.roleCount).toBe(
      sampleActiveRoleCount("harbor"),
    );
    expect(
      companyCardSample.facts.find(({ field }) => field === "headcount")?.value,
    ).toBe(String(string?.size?.headcount));
    expect(string?.setup).toBe("active");
    expect(sampleCompanyCards.find(({ key }) => key === "harbor")?.setup).toBe(
      "settingUp",
    );
  });

  it("gives every Company Brain item a source", () => {
    for (const item of companyCardSample.brainItems) {
      expect(item.source).not.toBe("");
    }
  });

  it("shows the ready card for String and the setting-up card for Harbor", () => {
    expect(companyCardTurns.map(({ id }) => id)).toEqual([
      "company-card.string",
      "company-card.harbor-new",
    ]);
    expect(companyCardTurns[0]?.reply.parts[0]?.data).toBe(companyCardSample);
    expect(companyCardTurns[1]?.reply.parts[0]?.data).toBe(
      companyCardSettingUpSample,
    );
  });

  it("routes every example, and the natural phrasings, to its own turn", () => {
    for (const turn of companyCardTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
    expect(matchV2ChatTurn("tell me about string please")?.id).toBe(
      "company-card.string",
    );
    expect(matchV2ChatTurn("What do we know about Harbor")?.id).toBe(
      "company-card.harbor-new",
    );
    expect(matchV2ChatTurn("Tell me about Stringent")).toBeNull();
  });

  it("offers a follow-up that opens an existing flow, and proposes nothing", () => {
    const followUp = companyCardTurns[1]?.reply.followUps[0] ?? "";

    expect(matchV2ChatTurn(followUp)?.id).toBe(
      "confirmation.create-draft-role",
    );
    expect(companyCardProposals).toEqual([]);
  });
});
