import { describe, expect, it } from "vitest";

import {
  parsePackPanelLocation,
  writePackPanelLocation,
  type PackPanelLocation,
} from "./pack-panel-url";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const parse = (query: string) =>
  parsePackPanelLocation(new URLSearchParams(query));
const open: PackPanelLocation = {
  candidateId: id(4),
  packId: id(1),
  roleId: id(2),
  tab: "decided",
  toolCallId: id(3),
};

describe("parsePackPanelLocation", () => {
  it("reads the pack, Role, tool call, tab and candidate", () => {
    expect(
      parse(
        `pack=${id(1)}&role=${id(2)}&call=${id(3)}&tab=decided&candidate=${id(4)}`,
      ),
    ).toEqual(open);
  });

  it("defaults the tab to Matches and the candidate to none", () => {
    expect(parse(`pack=${id(1)}&role=${id(2)}&call=${id(3)}`)).toEqual({
      candidateId: null,
      packId: id(1),
      roleId: id(2),
      tab: "matches",
      toolCallId: id(3),
    });
  });

  it.each(["approved", "rejected"])(
    "opens a saved %s URL in Decided",
    (tab) => {
      expect(
        parse(`pack=${id(1)}&role=${id(2)}&call=${id(3)}&tab=${tab}`)?.tab,
      ).toBe("decided");
    },
  );

  it("ignores a tab or candidate it does not know instead of closing", () => {
    expect(
      parse(`pack=${id(1)}&role=${id(2)}&call=${id(3)}&tab=all&candidate=x`),
    ).toMatchObject({ candidateId: null, tab: "matches" });
  });

  it("lower-cases an id so one result is one id", () => {
    expect(
      parse(
        `pack=${id(1).toUpperCase().replace("4000", "4000")}&role=${id(2)}&call=${id(3)}`,
      )?.packId,
    ).toBe(id(1));
  });

  it.each([
    ["no pack", `role=${id(2)}&call=${id(3)}`],
    ["a pack that is not an id", `pack=run&role=${id(2)}&call=${id(3)}`],
    ["no Role", `pack=${id(1)}&call=${id(3)}`],
    ["a Role that is not an id", `pack=${id(1)}&role=r&call=${id(3)}`],
    ["no call", `pack=${id(1)}&role=${id(2)}`],
    ["a call that is not an id", `pack=${id(1)}&role=${id(2)}&call=c`],
    [
      "a repeated pack",
      `pack=${id(1)}&pack=${id(5)}&role=${id(2)}&call=${id(3)}`,
    ],
    ["nothing", ""],
  ])("leaves the panel closed for %s", (_label, query) => {
    expect(parse(query)).toBeNull();
  });
});

describe("writePackPanelLocation", () => {
  it("writes the location and keeps the other parameters and the path", () => {
    const href = writePackPanelLocation("/chat/abc?x=1#top", open);
    const url = new URL(href, "https://example.test");
    expect(url.pathname).toBe("/chat/abc");
    expect(url.hash).toBe("#top");
    expect(url.searchParams.get("x")).toBe("1");
    expect(parsePackPanelLocation(url.searchParams)).toEqual(open);
  });

  it("removes only the panel's parameters to close", () => {
    const opened = writePackPanelLocation("/chat/abc?x=1", open);
    expect(writePackPanelLocation(opened, null)).toBe("/chat/abc?x=1");
  });

  it("replaces an earlier location instead of adding to it", () => {
    const first = writePackPanelLocation("/chat/abc", open);
    const second = writePackPanelLocation(first, {
      ...open,
      candidateId: null,
      tab: "matches",
    });
    const params = new URL(second, "https://example.test").searchParams;
    expect(params.getAll("pack")).toEqual([open.packId]);
    expect(params.has("candidate")).toBe(false);
    expect(params.get("tab")).toBe("matches");
  });
});
