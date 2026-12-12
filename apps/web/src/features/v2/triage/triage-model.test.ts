import { describe, expect, it } from "vitest";

import type { V2Focus } from "../kit/v2-focus-chips";
import {
  answeredItems,
  effectiveLabel,
  heldOpen,
  inFocus,
  selectedId,
} from "./triage-model";

const none: V2Focus = { companyId: null, roleId: null };

function counts(focus: V2Focus, sent = {}) {
  return [
    inFocus(heldOpen(sent), focus).length,
    inFocus(answeredItems(sent), focus).length,
  ];
}

describe("the Triage model", () => {
  it("counts what each focus shows", () => {
    expect(counts(none)).toEqual([2, 5]);
    expect(counts({ companyId: "northwind", roleId: null })).toEqual([1, 2]);
    expect(counts({ companyId: "lumen", roleId: null })).toEqual([0, 1]);
    expect(counts({ companyId: "harbor", roleId: null })).toEqual([0, 0]);
    expect(counts({ companyId: "northwind", roleId: "ae" })).toEqual([1, 2]);
    expect(counts({ companyId: "string", roleId: "pe" })).toEqual([0, 0]);
  });

  it("moves a sent reply from Held to the front of Answered", () => {
    const sent = { r1: { kind: "draft", text: "Hello" } } as const;
    const answered = answeredItems(sent);

    expect(heldOpen(sent).map((item) => item.id)).toEqual(["r2"]);
    expect(answered).toHaveLength(6);
    expect(answered[0]).toMatchObject({
      id: "r1",
      listTime: "justNow",
      held: null,
      answer: { by: "you", kind: "draft", text: "Hello" },
    });
  });

  it("counts the held replies across every focus", () => {
    expect(heldOpen({})).toHaveLength(2);
    expect(inFocus(heldOpen({}), { companyId: "lumen", roleId: null })).toEqual(
      [],
    );
    expect(heldOpen({})).toHaveLength(2);
  });

  it("lets the Member's label win over the AI's", () => {
    const [priya] = heldOpen({});

    expect(priya && effectiveLabel(priya, {})).toBe("interested");
    expect(priya && effectiveLabel(priya, { r1: "other" })).toBe("other");
  });

  it("falls back to the first reply when the preferred one is not listed", () => {
    const items = heldOpen({});

    expect(selectedId(items, "r2")).toBe("r2");
    expect(selectedId(items, "s1")).toBe("r1");
    expect(selectedId(items, null)).toBe("r1");
    expect(selectedId([], "r1")).toBeNull();
  });
});
