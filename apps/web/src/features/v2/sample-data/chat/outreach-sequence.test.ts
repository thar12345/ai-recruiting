// @vitest-environment node

import { describe, expect, it } from "vitest";

import { v2ChatScriptedTurns } from "@/features/v2/sample-data/chat";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { resolveV2ChatPart } from "@/features/v2/chat/parts/validate";
import { v2ChatPartSchemas } from "@/features/v2/chat/parts/part-schemas";
import { sampleOutreachTemplates } from "@/features/v2/sample-data/outreach";

import {
  outreachSequenceAwaitingSample,
  outreachSequenceProposals,
  outreachSequenceSample,
  outreachSequenceTurns,
} from "./outreach-sequence";

const schema = v2ChatPartSchemas["outreach-sequence"];
const rawPlaceholder = /\{(?:first|full|candidateCompany|ai|sender)\}/u;

describe("the outreach sequence sample data", () => {
  it("parses both samples and every part of every turn", () => {
    expect(schema.safeParse(outreachSequenceSample).success).toBe(true);
    expect(schema.safeParse(outreachSequenceAwaitingSample).success).toBe(true);
    for (const { reply } of outreachSequenceTurns) {
      for (const part of reply.parts) {
        expect(resolveV2ChatPart(part).status, part.kind).toBe("ok");
      }
    }
  });

  it("matches the outreach screen's sequence for each role", () => {
    for (const sample of [
      outreachSequenceSample,
      outreachSequenceAwaitingSample,
    ]) {
      const template = sampleOutreachTemplates.find(
        ({ id }) => id === sample.roleId,
      );

      expect(sample.version).toBe(template?.version);
      expect(sample.steps.map(({ delayDays }) => delayDays)).toEqual(
        template?.steps.map(({ waitDays }) => waitDays),
      );
    }
    expect(outreachSequenceSample.status).toBe("approved");
    expect(outreachSequenceAwaitingSample.status).toBe("awaitingApproval");
  });

  it("writes placeholders as display names and fills role, company and sender", () => {
    const text = JSON.stringify([
      outreachSequenceSample,
      outreachSequenceAwaitingSample,
    ]);

    expect(text).not.toMatch(rawPlaceholder);
    expect(text).toContain("{first_name}");
    expect(text).toContain("{personalised line}");
    expect(text).not.toContain("{role}");
    expect(text).not.toContain("{company}");
    expect(outreachSequenceSample.steps[0]?.subject).toBe(
      "Founding engineer at String",
    );
    expect(outreachSequenceAwaitingSample.steps[0]?.subject).toBe(
      "Senior Account Executive at Northwind",
    );
  });

  it("names a proposal that exists for the awaiting sequence", () => {
    const proposalIds = outreachSequenceProposals.map(({ id }) => id);

    expect(proposalIds).toEqual(["outreach-sequence.approve-northwind"]);
    expect(outreachSequenceAwaitingSample.status).toBe("awaitingApproval");
    if (outreachSequenceAwaitingSample.status === "awaitingApproval") {
      expect(proposalIds).toContain(outreachSequenceAwaitingSample.proposalId);
    }
    for (const proposal of outreachSequenceProposals) {
      expect(proposal.confirmation.proposalId).toBe(proposal.id);
    }
  });

  it("opens the awaiting sequence's confirmation in the same reply", () => {
    const turn = outreachSequenceTurns.find(
      ({ id }) => id === "outreach-sequence.ae",
    );

    expect(turn?.reply.parts.map(({ kind }) => kind)).toEqual([
      "outreach-sequence",
      "confirmation",
    ]);
  });

  it("keeps the turn id and example the foundation shipped", () => {
    const turn = outreachSequenceTurns.find(
      ({ id }) => id === "outreach-sequence.ae",
    );

    expect(turn?.examples).toContain(
      "Show the outreach sequence for this role",
    );
    expect(turn?.focus).toEqual({ company: "northwind", role: "ae" });
  });

  it("routes every example to its own turn through the matcher", () => {
    for (const turn of outreachSequenceTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("routes by company and falls back on the current focus", () => {
    expect(matchV2ChatTurn("show the northwind email steps")?.id).toBe(
      "outreach-sequence.ae",
    );
    expect(matchV2ChatTurn("show the string email steps")?.id).toBe(
      "outreach-sequence.fe",
    );
    expect(
      matchV2ChatTurn("show the outreach sequence", {
        companyId: "northwind",
        roleId: "ae",
      })?.id,
    ).toBe("outreach-sequence.ae");
    expect(
      matchV2ChatTurn("show the outreach sequence", {
        companyId: "string",
        roleId: "fe",
      })?.id,
    ).toBe("outreach-sequence.fe");
  });

  it("leaves the word template to the Northwind template approval", () => {
    expect(
      matchV2ChatTurn("Is the Northwind outreach template ready to go?")?.id,
    ).toBe("confirmation.approve-template");
    for (const turn of outreachSequenceTurns) {
      for (const pattern of turn.patterns) {
        expect(pattern.test("outreach template")).toBe(false);
      }
    }
  });

  it("offers only follow-ups that route to a turn", () => {
    for (const { reply } of outreachSequenceTurns) {
      for (const followUp of reply.followUps) {
        expect(matchV2ChatTurn(followUp), followUp).not.toBeNull();
      }
    }
  });

  it("keeps every turn in the combined index", () => {
    const ids = v2ChatScriptedTurns.map(({ id }) => id);

    for (const { id } of outreachSequenceTurns) expect(ids).toContain(id);
  });
});
