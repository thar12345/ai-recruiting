import { describe, expect, it } from "vitest";
import { parseScopedId } from "./scoped-review-query";

describe("parseScopedId", () => {
  it("distinguishes an absent id from a valid id", () => {
    expect(parseScopedId(undefined)).toEqual({ kind: "absent" });
    expect(parseScopedId("8A9C5A20-62E8-4B65-8DDB-646A271A2A83")).toEqual({
      kind: "valid",
      value: "8a9c5a20-62e8-4b65-8ddb-646a271a2a83",
    });
  });
  it("rejects malformed and duplicate query values", () => {
    expect(parseScopedId("not-an-id")).toEqual({ kind: "invalid" });
    expect(
      parseScopedId([
        "8a9c5a20-62e8-4b65-8ddb-646a271a2a83",
        "8a9c5a20-62e8-4b65-8ddb-646a271a2a83",
      ]),
    ).toEqual({ kind: "invalid" });
  });
});
