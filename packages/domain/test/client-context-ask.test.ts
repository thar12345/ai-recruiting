import { describe, expect, it } from "vitest";

import {
  clientContextSourceGroups,
  contextAskCatalogue,
  contextAskCodes,
  contextAskCodesFor,
  contextAskCodesForSection,
  contextAskMemberQuestionCode,
  contextAskScopes,
  contextAskSourceHints,
  contextBrainSectionsFor,
  contextItemKinds,
  contextRequestAskCodes,
  findContextAsk,
} from "../src/index.js";

describe("context ask catalogue", () => {
  it("has unique, well-formed codes whose prefix is the scope", () => {
    expect(new Set(contextAskCodes).size).toBe(contextAskCodes.length);
    for (const entry of contextAskCatalogue) {
      expect(entry.code).toMatch(/^(company|role)_[a-z_]{3,60}$/u);
      expect(entry.code.startsWith(`${entry.scope}_`)).toBe(true);
    }
  });

  it("has nine asks per scope, in catalogue order", () => {
    for (const scope of contextAskScopes) {
      const codes = contextAskCodesFor(scope);
      expect(codes).toHaveLength(9);
      expect(codes).toEqual(
        contextAskCatalogue
          .filter((entry) => entry.scope === scope)
          .map((entry) => entry.code),
      );
    }
    expect(contextAskCodes).toHaveLength(18);
  });

  it("gives every ask a sentence, item kinds and source groups from the closed lists", () => {
    for (const entry of contextAskCatalogue) {
      expect(entry.text.length).toBeGreaterThanOrEqual(10);
      expect(entry.text.length).toBeLessThanOrEqual(200);
      expect(entry.text.endsWith(".")).toBe(true);
      expect(entry.itemKinds.length).toBeGreaterThan(0);
      expect(entry.sourceGroups.length).toBeGreaterThan(0);
      for (const kind of entry.itemKinds) {
        expect(contextItemKinds).toContain(kind);
      }
      for (const group of entry.sourceGroups) {
        expect(clientContextSourceGroups).toContain(group);
      }
      expect(new Set(entry.itemKinds).size).toBe(entry.itemKinds.length);
      expect(new Set(entry.sourceGroups).size).toBe(entry.sourceGroups.length);
    }
  });

  it("describes what Provena needs and never tells the assistant to act", () => {
    const instruction =
      /\b(search|use|call|fetch|look|find|connector|tool|slack|google|drive|gmail|notion|claude)\b/iu;
    for (const entry of contextAskCatalogue) {
      expect(entry.text).not.toMatch(instruction);
      expect(entry.text.endsWith("?")).toBe(false);
    }
  });

  it("is frozen", () => {
    expect(Object.isFrozen(contextAskCatalogue)).toBe(true);
    expect(Object.isFrozen(contextAskCatalogue[0])).toBe(true);
    expect(Object.isFrozen(contextAskCatalogue[0]?.sourceGroups)).toBe(true);
  });

  it("finds an ask by code and answers null for an unknown code", () => {
    expect(findContextAsk("role_job_description")?.scope).toBe("role");
    expect(findContextAsk("company_overview_product")?.scope).toBe("company");
    expect(findContextAsk("role_unknown")).toBeNull();
    expect(findContextAsk("")).toBeNull();
  });

  it("keeps only the allowed source groups, in the ask's order", () => {
    const entry = findContextAsk("company_competitors");
    expect(entry).not.toBeNull();
    if (entry === null) return;
    expect(contextAskSourceHints(entry, ["slack", "google_drive"])).toEqual([
      "google_drive",
      "slack",
    ]);
    expect(contextAskSourceHints(entry, ["slack"])).toEqual(["slack"]);
  });

  it("returns no hint when every usual source is disallowed", () => {
    const entry = findContextAsk("role_hire_discussions");
    expect(entry).not.toBeNull();
    if (entry === null) return;
    expect(contextAskSourceHints(entry, ["notion", "meeting_notes"])).toEqual(
      [],
    );
    expect(contextAskSourceHints(entry, [])).toEqual([]);
  });

  it("ignores an allowed group the catalogue does not know", () => {
    const entry = findContextAsk("role_hire_discussions");
    if (entry === null) throw new Error("catalogue is missing an ask");
    expect(contextAskSourceHints(entry, ["slack", "carrier_pigeon"])).toEqual([
      "slack",
    ]);
  });
});

describe("member question and section map", () => {
  it("lists the catalogue codes and then the member question", () => {
    expect(contextAskMemberQuestionCode).toBe("member_question");
    expect(contextRequestAskCodes).toEqual([
      ...contextAskCodes,
      "member_question",
    ]);
    expect(contextAskCodes).not.toContain("member_question");
    expect(findContextAsk("member_question")).toBeNull();
  });

  it("maps every section of each scope to asks of that scope, in catalogue order", () => {
    for (const scope of contextAskScopes) {
      const order = contextAskCodesFor(scope);
      const used = new Set<string>();
      for (const section of contextBrainSectionsFor(scope)) {
        const codes = contextAskCodesForSection(scope, section);
        expect(codes.length).toBeGreaterThanOrEqual(1);
        expect(new Set(codes).size).toBe(codes.length);
        for (const code of codes) {
          expect(order).toContain(code);
          used.add(code);
        }
        expect([...codes]).toEqual(
          order.filter((code) => codes.includes(code)),
        );
      }
      for (const code of used) expect(order).toContain(code);
    }
  });

  it("never raises the two asks no section needs", () => {
    const raised = new Set<string>();
    for (const scope of contextAskScopes) {
      for (const section of contextBrainSectionsFor(scope)) {
        for (const code of contextAskCodesForSection(scope, section)) {
          raised.add(code);
        }
      }
    }
    expect(contextAskCodes.filter((code) => !raised.has(code))).toEqual([
      "company_past_hire_sources",
      "role_interview_process",
    ]);
  });

  it("answers nothing for a section of the other scope", () => {
    expect(contextAskCodesForSection("role", "what_they_do")).toEqual([]);
    expect(contextAskCodesForSection("company", "must_have")).toEqual([]);
  });
});
