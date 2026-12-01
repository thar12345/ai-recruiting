import { marketSignalFunctionKeys } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  marketTeamOpennessHref,
  parseMarketTeamChoice,
} from "./market-team-openness-query";

describe("the team a company page is asked for", () => {
  it.each(marketSignalFunctionKeys)("reads %s", (team) => {
    expect(parseMarketTeamChoice({ team })).toBe(team);
  });

  it.each([
    ["no team", {}],
    ["an unknown team", { team: "astronaut" }],
    ["other, which only a Member's correction can choose", { team: "other" }],
    ["a team in another case", { team: "Sales" }],
    ["a repeated team", { team: ["sales", "engineering"] }],
    ["an empty team", { team: "" }],
    ["a team that is only an object key", { team: "constructor" }],
  ])("reads %s as no choice", (_name, searchParams) => {
    expect(parseMarketTeamChoice(searchParams)).toBeNull();
  });

  it("writes the address of a page with a team chosen", () => {
    expect(marketTeamOpennessHref("/beta/market-signals/abc", "sales")).toBe(
      "/beta/market-signals/abc?team=sales",
    );
  });
});
