// @vitest-environment node

import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { v2ChatAssistantMessageSchema } from "@/features/v2/chat/parts/message";
import { sampleSourcingByRole } from "@/features/v2/sample-data/sourcing";

import {
  roleBrainMustHavesSample,
  roleBrainProposals,
  roleBrainSample,
  roleBrainTurns,
} from "./role-brain";

const fe = sampleSourcingByRole.fe;

describe("the role brain sample data", () => {
  it("lists the must-haves the merged sourcing screen checks", () => {
    const section = roleBrainSample.sections.find(
      ({ title }) => title === "Must-haves",
    );
    const checked = new Set(
      fe.queue.flatMap(({ checks }) => checks.map(({ mustHave }) => mustHave)),
    );

    expect(section?.items.map(({ text }) => text)).toEqual([...checked]);
  });

  it("carries the latest version the sourcing personas were built on", () => {
    const versions = fe.personas.flatMap(({ origin }) =>
      origin.kind === "agent" && origin.roleBrainVersion !== null
        ? [origin.roleBrainVersion]
        : [],
    );

    expect(roleBrainSample.version).toBe(Math.max(...versions));
  });

  it("keeps the short sample to the must-haves", () => {
    expect(roleBrainMustHavesSample.sections.map(({ title }) => title)).toEqual(
      ["Must-haves"],
    );
  });

  it("routes every example to its own turn, under the focus the turn sets", () => {
    for (const turn of roleBrainTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
        expect(
          matchV2ChatTurn(example, {
            companyId: turn.focus?.company ?? "string",
            roleId: turn.focus?.role ?? null,
          })?.id,
          example,
        ).toBe(turn.id);
      }
    }
  });

  it("keeps the turn and the example the foundation shipped", () => {
    const shipped = roleBrainTurns.find(({ id }) => id === "role-brain.fe");

    expect(shipped?.examples).toContain("Show the Role Brain for this role");
  });

  it("parses every reply and routes every follow-up to a turn", () => {
    for (const { reply } of roleBrainTurns) {
      expect(v2ChatAssistantMessageSchema.safeParse(reply).success).toBe(true);
      for (const followUp of reply.followUps) {
        expect(matchV2ChatTurn(followUp), followUp).not.toBeNull();
      }
    }
  });

  it("offers the suggestion of the sourcing screen, and a proposal for it", () => {
    const turn = roleBrainTurns.find(
      ({ id }) => id === "role-brain.suggested-change",
    );
    const proposal = roleBrainProposals.find(
      ({ id }) => id === "role-brain.typed-language",
    );

    expect(turn?.reply.text).toBe(fe.suggestion?.text);
    expect(proposal?.confirmation.quote).toBe(fe.suggestion?.evidence);
    expect(turn?.reply.parts).toEqual([
      { kind: "confirmation", data: proposal?.confirmation },
    ]);
    expect(proposal?.confirmation.proposalId).toBe(proposal?.id);
  });

  it("opens only proposals that exist", () => {
    const ids = new Set(roleBrainProposals.map(({ id }) => id));
    const opened = roleBrainTurns.flatMap(({ reply }) =>
      reply.parts.flatMap((part) =>
        part.kind === "confirmation" &&
        typeof part.data === "object" &&
        part.data !== null &&
        "proposalId" in part.data &&
        typeof part.data.proposalId === "string"
          ? [part.data.proposalId]
          : [],
      ),
    );

    expect(opened.length).toBeGreaterThan(0);
    for (const id of opened) expect(ids.has(id), id).toBe(true);
  });

  it("does not claim another kind's phrasing", () => {
    for (const prompt of [
      "What needs my attention today?",
      "Who's waiting for review?",
      "Approve the strong candidates",
      "How is this role doing?",
      "Pause sourcing for this role",
      "Reply to the held message",
    ]) {
      expect(matchV2ChatTurn(prompt)?.id.startsWith("role-brain.")).toBe(false);
    }
  });
});
