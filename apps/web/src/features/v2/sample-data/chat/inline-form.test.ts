// @vitest-environment node

import { describe, expect, it } from "vitest";

import { inlineFormSchema } from "@/features/v2/chat/parts/inline-form/schema";
import { v2ChatScriptedTurns } from "@/features/v2/sample-data/chat";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";

import {
  inlineFormCompanySample,
  inlineFormHarborSample,
  inlineFormProposals,
  inlineFormSample,
  inlineFormTurns,
} from "./inline-form";

const turnIds = new Set(inlineFormTurns.map(({ id }) => id));
const otherTurns = v2ChatScriptedTurns.filter(({ id }) => !turnIds.has(id));

describe("the inline form sample data", () => {
  it("has valid payloads", () => {
    for (const sample of [
      inlineFormSample,
      inlineFormHarborSample,
      inlineFormCompanySample,
    ]) {
      expect(inlineFormSchema.safeParse(sample).success).toBe(true);
    }
  });

  it("answers each example with its own turn", () => {
    for (const turn of inlineFormTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
        expect(matchV2ChatTurn(`${example}?`)?.id, example).toBe(turn.id);
      }
    }
  });

  it("matches the phrasings the patterns allow", () => {
    expect(matchV2ChatTurn("add a ROLE!")?.id).toBe("inline-form.create-role");
    expect(matchV2ChatTurn("Start a new role")?.id).toBe(
      "inline-form.create-role",
    );
    expect(matchV2ChatTurn("Add a role for Harbor.")?.id).toBe(
      "inline-form.create-role-harbor",
    );
    expect(matchV2ChatTurn("Create a new role at Harbor")?.id).toBe(
      "inline-form.create-role-harbor",
    );
    expect(matchV2ChatTurn("Create a new company")?.id).toBe(
      "inline-form.add-company",
    );
  });

  it("never claims a prompt that belongs to another kind", () => {
    for (const { examples, id } of otherTurns) {
      for (const example of examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(id);
        for (const turn of inlineFormTurns) {
          expect(
            turn.patterns.some((pattern) => pattern.test(example)),
            `${turn.id} claims "${example}"`,
          ).toBe(false);
        }
      }
    }
  });

  it("leaves creating a Draft role by name to its confirmation", () => {
    const prompt = "Create a role called Founding Designer at Harbor";

    expect(matchV2ChatTurn(prompt)?.id).toBe("confirmation.create-draft-role");
    expect(
      matchV2ChatTurn(prompt, { companyId: "harbor", roleId: null })?.id,
    ).toBe("confirmation.create-draft-role");
    for (const turn of inlineFormTurns) {
      expect(turn.patterns.some((pattern) => pattern.test(prompt))).toBe(false);
    }
  });

  it("gives every form a proposal that exists and confirms itself", () => {
    const proposals = new Map(inlineFormProposals.map((p) => [p.id, p]));

    for (const turn of inlineFormTurns) {
      for (const part of turn.reply.parts) {
        const data = inlineFormSchema.parse(part.data);
        const proposal = proposals.get(data.proposalId);

        expect(proposal, data.proposalId).toBeDefined();
        expect(proposal?.confirmation.proposalId).toBe(proposal?.id);
      }
    }
  });

  it("prefixes unique ids with the kind", () => {
    for (const ids of [
      inlineFormTurns.map(({ id }) => id),
      inlineFormProposals.map(({ id }) => id),
    ]) {
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id.startsWith("inline-form.")).toBe(true);
    }
  });
});
