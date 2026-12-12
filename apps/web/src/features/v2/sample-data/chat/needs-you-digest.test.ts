// @vitest-environment node

import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";

import { sampleCandidates } from "../candidates";
import { sampleHomeDashboard } from "../home";
import { sampleOutreachTemplates } from "../outreach";
import { sampleSourcingByRole } from "../sourcing";
import { sampleHeldReplies } from "../triage";
import {
  needsYouDigestAccountExecutiveSample,
  needsYouDigestClearSample,
  needsYouDigestProposals,
  needsYouDigestSample,
  needsYouDigestTurns,
} from "./needs-you-digest";

function itemOf(
  sample: typeof needsYouDigestSample,
  kind: string,
): { reason: string; title: string } {
  if (sample.state !== "items") throw new Error("not an items digest");

  const item = sample.items.find((candidate) => candidate.kind === kind);

  if (item === undefined) throw new Error(`no ${kind} item`);

  return item;
}

describe("the needs-you digest sample data", () => {
  it("counts the review queue from the sourcing sample", () => {
    const { queue } = sampleSourcingByRole.fe;
    const verdicts = queue.map(({ verdict }) => verdict);

    expect(queue).toHaveLength(4);
    expect(verdicts.filter((verdict) => verdict === "strong")).toHaveLength(2);
    expect(verdicts.filter((verdict) => verdict === "maybe")).toHaveLength(1);
    expect(verdicts.filter((verdict) => verdict === "secondLook")).toHaveLength(
      1,
    );
    expect(itemOf(needsYouDigestSample, "review")).toMatchObject({
      title: "4 candidates to review",
      reason: "2 strong · 1 maybe · 1 second look",
    });
  });

  it("names the held reply of each role and what it asked", () => {
    for (const [sample, roleId] of [
      [needsYouDigestSample, "fe"],
      [needsYouDigestAccountExecutiveSample, "ae"],
    ] as const) {
      const held = sampleHeldReplies.filter((reply) => reply.roleId === roleId);
      const item = itemOf(sample, "reply");

      expect(held).toHaveLength(1);
      expect(item.title).toBe(`Reply held: ${held[0]?.candidate.name}`);
      for (const fact of held[0]?.missingFacts ?? []) {
        expect(item.reason.toLowerCase()).toContain(fact.toLowerCase());
      }
    }
  });

  it("takes the brief suggestion's evidence word for word", () => {
    expect(sampleSourcingByRole.fe.suggestion?.evidence).toBe(
      "6 approvals without the must-have, across cycles 2 and 3",
    );
    expect(itemOf(needsYouDigestSample, "brief").reason).toBe(
      sampleSourcingByRole.fe.suggestion?.evidence,
    );
  });

  it("names the candidate with the client and how long the client has had them", () => {
    const withClient = sampleCandidates.find(
      ({ roleId, stage }) => roleId === "fe" && stage === "withClient",
    );
    const overdue = sampleHomeDashboard.dueToday.find(
      (item) =>
        item.kind === "chaseDecision" &&
        item.due === "overdue" &&
        item.roleId === "fe",
    );

    expect(withClient?.name).toBe("Aiko Tanaka");
    expect(overdue).toMatchObject({ businessDays: 4 });
    expect(itemOf(needsYouDigestSample, "client")).toEqual(
      expect.objectContaining({
        title: "Client decision overdue: Aiko Tanaka",
        reason: "Submitted to String 4 business days ago",
      }),
    );
  });

  it("shows the Northwind template only while it awaits approval", () => {
    const template = sampleOutreachTemplates.find(({ id }) => id === "ae");

    expect(template?.status).toBe("awaiting");
    expect(
      itemOf(needsYouDigestAccountExecutiveSample, "template").reason,
    ).toBe(
      `Version ${template?.version} of the Northwind sequence is ready for your review`,
    );
    expect(sampleSourcingByRole.ae.queue).toHaveLength(2);
    expect(itemOf(needsYouDigestAccountExecutiveSample, "review").reason).toBe(
      "1 strong · 1 maybe",
    );
  });

  it("clears Product Engineer because it is paused with nothing queued or held", () => {
    expect(sampleSourcingByRole.pe.queue).toEqual([]);
    expect(sampleSourcingByRole.pe.pause).not.toBeNull();
    expect(sampleHeldReplies.some(({ roleId }) => roleId === "pe")).toBe(false);
    expect(needsYouDigestClearSample).toEqual({
      state: "clear",
      roleId: "pe",
      sourcing: "paused",
    });
  });

  it("keeps the shipped turn id and first example", () => {
    expect(needsYouDigestTurns[0]?.id).toBe("needs-you-digest.today");
    expect(needsYouDigestTurns[0]?.examples[0]).toBe(
      "What needs my attention today?",
    );
    expect(needsYouDigestProposals).toEqual([]);
  });

  it("routes every example prompt to its own turn through the matcher", () => {
    for (const turn of needsYouDigestTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("routes a looser phrasing, and leaves unrelated questions alone", () => {
    expect(matchV2ChatTurn("what needs my attention")?.id).toBe(
      "needs-you-digest.today",
    );
    expect(matchV2ChatTurn("What is the weather today?")).toBeNull();
  });

  it("answers with the card alone, plus Open in Home on the first turn", () => {
    for (const { reply } of needsYouDigestTurns) {
      expect(reply.text).toBe("");
      expect(reply.checked).toEqual([
        "Sourcing",
        "Triage",
        "Outreach",
        "Candidates",
      ]);
      expect(reply.parts.map(({ kind }) => kind)).toEqual(["needs-you-digest"]);
      expect(reply.followUps).toEqual([]);
    }
    expect(needsYouDigestTurns.map(({ reply }) => reply.openIn)).toEqual([
      [{ screen: "home" }],
      [],
      [],
    ]);
  });

  it("switches the pickers to the role each answer is about", () => {
    expect(needsYouDigestTurns.map(({ focus }) => focus)).toEqual([
      { company: "string", role: "fe" },
      { company: "string", role: "pe" },
      { company: "northwind", role: "ae" },
    ]);
  });
});
