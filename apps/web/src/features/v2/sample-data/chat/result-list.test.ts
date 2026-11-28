// @vitest-environment node

import { describe, expect, it } from "vitest";

import { v2ChatAssistantMessageSchema } from "@/features/v2/chat/parts/message";
import { resolveV2ChatPart } from "@/features/v2/chat/parts/validate";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";

import { sampleDatabase } from "../database";
import {
  resultListFallbackPrompts,
  resultListFallbackReply,
  resultListProposals,
  resultListSample,
  resultListSuggestedSample,
  resultListTurns,
} from "./result-list";

describe("the result list sample data", () => {
  it("parses every sample, turn reply and the fallback", () => {
    for (const reply of [
      ...resultListTurns.map((turn) => turn.reply),
      resultListFallbackReply,
    ]) {
      expect(v2ChatAssistantMessageSchema.safeParse(reply).success).toBe(true);
      for (const part of reply.parts) {
        expect(resolveV2ChatPart(part).status).toBe("ok");
      }
    }
    for (const data of [resultListSample, resultListSuggestedSample]) {
      expect(resolveV2ChatPart({ kind: "result-list", data }).status).toBe(
        "ok",
      );
    }
  });

  it("routes every example prompt to its own turn through the matcher", () => {
    for (const turn of resultListTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("keeps the shipped turn id and example", () => {
    expect(resultListTurns[0]?.id).toBe("result-list.talent-updates");
    expect(resultListTurns[0]?.examples[0]).toBe(
      "Which tracked companies picked up new signals?",
    );
  });

  it("offers fallback prompts in order, each routed to a turn", () => {
    const [part] = resultListFallbackReply.parts;
    const resolved = part === undefined ? null : resolveV2ChatPart(part);
    const asks =
      resolved?.status === "ok" && "items" in resolved.data
        ? resolved.data.items.map((item) => ("ask" in item ? item.ask : null))
        : [];

    expect(resultListFallbackReply.checked).toEqual([]);
    expect(resultListFallbackReply.openIn).toEqual([]);
    expect(resultListFallbackReply.followUps).toEqual([]);
    expect(asks).toEqual([...resultListFallbackPrompts]);
    expect(resultListFallbackPrompts).toHaveLength(8);
    for (const prompt of resultListFallbackPrompts) {
      expect(matchV2ChatTurn(prompt), prompt).not.toBeNull();
    }
  });

  it("answers an unrelated prompt with no turn, so the fallback shows", () => {
    expect(matchV2ChatTurn("hello there")).toBeNull();
  });

  it("names only tracked companies that exist in the database sample", () => {
    const names = sampleDatabase.companies.map((company) => company.name);

    for (const item of resultListSample.items) {
      const company = item.title.split(" · ")[0];

      expect(names, item.title).toContain(company);
    }
  });

  it("opens only database views the database screen reads", () => {
    for (const item of resultListSample.items) {
      expect(["signals", "companies"]).toContain(item.target?.view);
      expect(item.target?.screen).toBe("database");
    }
  });

  it("ships no proposals", () => {
    expect(resultListProposals).toEqual([]);
  });
});
