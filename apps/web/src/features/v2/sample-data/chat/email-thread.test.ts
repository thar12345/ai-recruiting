// @vitest-environment node

import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { v2ChatPartSchemas } from "@/features/v2/chat/parts/part-schemas";
import { normaliseV2ChatPrompt } from "@/features/v2/chat/parts/script";
import { v2ChatScriptedTurns } from "@/features/v2/sample-data/chat";

import {
  emailThreadProposals,
  emailThreadSample,
  emailThreadSamples,
  emailThreadTurns,
} from "./email-thread";

describe("the email thread sample data", () => {
  it("parses every variant, and the sample is the held thread", () => {
    for (const data of Object.values(emailThreadSamples)) {
      expect(v2ChatPartSchemas["email-thread"].safeParse(data).success).toBe(
        true,
      );
    }
    expect(emailThreadSample).toBe(emailThreadSamples.held);
  });

  it("keeps the turns the foundation shipped", () => {
    const priya = emailThreadTurns.find(
      ({ id }) => id === "email-thread.priya",
    );

    expect(priya?.examples[0]).toBe("Show the thread with Priya Raman");
  });

  it("routes every example to its own turn through the matcher", () => {
    for (const turn of emailThreadTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("offers the held reply as the next step, and only for the held thread", () => {
    const next = "Reply to the held message";
    const held = emailThreadTurns.find(({ id }) => id === "email-thread.priya");
    const target = v2ChatScriptedTurns.find(
      ({ id }) => id === "reply-draft.held-priya",
    );

    expect(held?.reply.followUps).toEqual([next]);
    expect(target?.examples.map(normaliseV2ChatPrompt)).toContain(
      normaliseV2ChatPrompt(next),
    );
    for (const turn of emailThreadTurns.filter((other) => other !== held)) {
      expect(turn.reply.followUps, turn.id).toEqual([]);
    }
  });

  it("switches the pickers to a company and role that belong together", () => {
    const pairs = emailThreadTurns.map(({ focus }) => focus);

    expect(pairs).toEqual([
      { company: "string", role: "fe" },
      { company: "northwind", role: "ae" },
      { company: "northwind", role: "ae" },
    ]);
  });

  it("shows an email thread in every turn and has no proposal", () => {
    for (const turn of emailThreadTurns) {
      expect(turn.reply.parts.map(({ kind }) => kind)).toEqual([
        "email-thread",
      ]);
    }
    expect(emailThreadProposals).toEqual([]);
  });
});
