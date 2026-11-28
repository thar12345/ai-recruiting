import { describe, expect, it } from "vitest";

import { sampleMcpRecords } from "../sample-data/mcp";
import {
  brainOf,
  createMcpState,
  mcpReducer,
  sourcesOf,
  usedInCount,
  type McpAction,
  type McpState,
} from "./mcp-state";

function run(state: McpState, ...actions: McpAction[]): McpState {
  return actions.reduce(mcpReducer, state);
}

const pull = (companyId: McpAction["companyId"]): McpAction[] => [
  { type: "pullStarted", companyId },
  { type: "pullSucceeded", companyId },
];

describe("mcpReducer pulls", () => {
  it("runs one pull at a time and ignores a second start", () => {
    const started = run(createMcpState(), {
      type: "pullStarted",
      companyId: "string",
    });

    expect(started.pullingCompanyId).toBe("string");
    expect(
      mcpReducer(started, { type: "pullStarted", companyId: "northwind" }),
    ).toBe(started);
  });

  it("starts a pull only for an active connector", () => {
    const state = createMcpState();

    for (const companyId of ["lumen", "harbor"] as const) {
      expect(mcpReducer(state, { type: "pullStarted", companyId })).toBe(state);
    }
  });

  it("ignores a result for a pull that is not running", () => {
    const state = createMcpState();

    expect(
      mcpReducer(state, { type: "pullSucceeded", companyId: "string" }),
    ).toBe(state);
    expect(mcpReducer(state, { type: "pullFailed", companyId: "string" })).toBe(
      state,
    );
  });

  it("adds the new sources first and moves each fed Brain to a new version", () => {
    const state = run(createMcpState(), ...pull("string"));
    const record = state.records.string;

    expect(state.pullingCompanyId).toBeNull();
    expect(state.lastPull).toEqual({ companyId: "string", result: "added" });
    expect(brainOf(record, null)?.version).toBe(5);
    expect(brainOf(record, "fe")?.version).toBe(4);
    expect(brainOf(record, "pe")?.version).toBe(2);
    expect(brainOf(record, null)?.updatedAt).toBeNull();
    expect(brainOf(record, "fe")?.updatedAt).toBeNull();
    expect(brainOf(record, "pe")?.updatedAt).not.toBeNull();
    expect(sourcesOf(record, "fe")[0]?.title).toBe(
      "#hiring thread with the CTO, 27 Nov",
    );
    expect(sourcesOf(record, null)[0]?.title).toBe("#announcements, 27 Nov");
    expect(record.connector).toMatchObject({ lastPullAt: null });
  });

  it("flags the new sources and Brain items, and nothing else", () => {
    const state = run(createMcpState(), ...pull("string"));

    expect(state.newSourceIds).toEqual([
      "string-hiring-thread-27-nov",
      "string-announcements-27-nov",
    ]);
    expect(state.newItemIds).toEqual([
      "string-fe-nice-2",
      "string-company-momentum-3",
    ]);
  });

  it("puts the new item at the end of its section and counts the source's use", () => {
    const record = run(createMcpState(), ...pull("string")).records.string;
    const nice = brainOf(record, "fe")?.sections.find(
      (section) => section.key === "niceToHaves",
    );

    expect(nice?.items.map((item) => item.id)).toEqual([
      "string-fe-nice-1",
      "string-fe-nice-2",
    ]);
    expect(
      usedInCount(brainOf(record, "fe"), "string-hiring-thread-27-nov"),
    ).toBe(1);
    expect(usedInCount(brainOf(record, "fe"), "string-kickoff-call")).toBe(6);
    expect(usedInCount(brainOf(record, null), "string-kickoff-call")).toBe(2);
  });

  it("leaves the original sample records untouched", () => {
    run(createMcpState(), ...pull("string"));

    expect(brainOf(sampleMcpRecords.string, null)?.version).toBe(4);
    expect(sampleMcpRecords.string.sources).toHaveLength(10);
  });

  it("brings back nothing new on a second pull, and keeps the versions", () => {
    const once = run(createMcpState(), ...pull("string"));
    const twice = run(once, ...pull("string"));

    expect(twice.lastPull).toEqual({
      companyId: "string",
      result: "nothingNew",
    });
    expect(twice.records.string.sources).toEqual(once.records.string.sources);
    expect(brainOf(twice.records.string, null)?.version).toBe(5);
    expect(twice.newItemIds).toEqual(once.newItemIds);
  });

  it("brings back nothing new for Northwind and still counts as a pull", () => {
    const state = run(createMcpState(), ...pull("northwind"));

    expect(state.lastPull).toEqual({
      companyId: "northwind",
      result: "nothingNew",
    });
    expect(brainOf(state.records.northwind, null)?.version).toBe(2);
    expect(state.records.northwind.connector).toMatchObject({
      lastPullAt: null,
    });
  });

  it("records a failed pull without adding anything", () => {
    const state = run(
      createMcpState(),
      { type: "pullStarted", companyId: "string" },
      { type: "pullFailed", companyId: "string" },
    );

    expect(state.pullingCompanyId).toBeNull();
    expect(state.lastPull).toEqual({ companyId: "string", result: "failed" });
    expect(state.records).toBe(createMcpState().records);
    expect(state.newSourceIds).toEqual([]);
  });

  it("clears the last result when the next pull starts", () => {
    const state = run(createMcpState(), ...pull("string"), {
      type: "pullStarted",
      companyId: "string",
    });

    expect(state.lastPull).toBeNull();
  });
});

describe("mcpReducer reconnect and resend", () => {
  it("records a reconnect request only for an inactive connector", () => {
    const state = createMcpState();

    expect(
      run(state, { type: "reconnectAsked", companyId: "lumen" }).reconnectAsked,
    ).toEqual(["lumen"]);
    expect(
      mcpReducer(state, { type: "reconnectAsked", companyId: "string" }),
    ).toBe(state);
  });

  it("records a resent invite only for a connector that never connected", () => {
    const state = createMcpState();

    expect(
      run(state, { type: "inviteResent", companyId: "harbor" }).inviteResent,
    ).toEqual(["harbor"]);
    expect(
      mcpReducer(state, { type: "inviteResent", companyId: "lumen" }),
    ).toBe(state);
  });

  it("does not record the same request twice", () => {
    const once = run(createMcpState(), {
      type: "reconnectAsked",
      companyId: "lumen",
    });

    expect(
      run(once, { type: "reconnectAsked", companyId: "lumen" }).reconnectAsked,
    ).toEqual(["lumen"]);
  });
});
