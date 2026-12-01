import {
  marketNewsDetailStrengths,
  marketNewsFunctionKeys,
  marketNewsResearchDetails,
  marketNewsResearchKinds,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  marketNewsResearchDatePattern,
  marketNewsResearchJsonSchema,
  marketNewsResearchLimits,
  marketNewsResearchOutputSchema,
} from "../src/index.ts";

const event = {
  company: { domain: "northwind-robotics.example", name: "Northwind Robotics" },
  detail: "scale_notable",
  function: null,
  kind: "layoffs",
  occurredOn: "2026-11-10",
  sourceUrl: "https://news.example/stories/northwind-layoffs",
};

const answer = { events: [event] };

function parses(value: unknown): boolean {
  return marketNewsResearchOutputSchema.safeParse(value).success;
}

function without<T extends Record<string, unknown>>(value: T, key: string) {
  return Object.fromEntries(
    Object.entries(value).filter(([entry]) => entry !== key),
  );
}

describe("market news research output", () => {
  it("accepts events, and accepts none", () => {
    expect(parses(answer)).toBe(true);
    expect(parses({ events: [] })).toBe(true);
    expect(
      parses({
        events: [
          {
            ...event,
            company: { domain: null, name: "Northwind Robotics" },
            occurredOn: null,
          },
        ],
      }),
    ).toBe(true);
  });

  it("refuses an extra or a missing key at every level", () => {
    expect(parses({ ...answer, summary: "x" })).toBe(false);
    expect(parses({})).toBe(false);
    expect(parses({ events: [{ ...event, title: "x" }] })).toBe(false);
    expect(
      parses({
        events: [{ ...event, company: { ...event.company, id: "x" } }],
      }),
    ).toBe(false);
    for (const key of [
      "company",
      "detail",
      "function",
      "kind",
      "occurredOn",
      "sourceUrl",
    ]) {
      expect(parses({ events: [without(event, key)] })).toBe(false);
    }
    for (const key of ["domain", "name"]) {
      expect(
        parses({
          events: [{ ...event, company: without(event.company, key) }],
        }),
      ).toBe(false);
    }
  });

  it("refuses a value of the wrong type", () => {
    expect(parses({ events: "none" })).toBe(false);
    expect(parses({ events: {} })).toBe(false);
    expect(parses({ events: [null] })).toBe(false);
    expect(parses({ events: [{ ...event, kind: 1 }] })).toBe(false);
    expect(parses({ events: [{ ...event, function: 1 }] })).toBe(false);
    expect(parses({ events: [{ ...event, function: ["sales"] }] })).toBe(false);
    expect(parses({ events: [{ ...event, occurredOn: 20261110 }] })).toBe(
      false,
    );
    expect(parses({ events: [{ ...event, sourceUrl: null }] })).toBe(false);
    expect(
      parses({ events: [{ ...event, company: { domain: 1, name: "x" } }] }),
    ).toBe(false);
  });

  it("accepts a function as null or a string, and leaves the closed list to the schema and the grounding", () => {
    expect(parses({ events: [{ ...event, function: "sales" }] })).toBe(true);
    expect(parses({ events: [{ ...event, function: null }] })).toBe(true);
    expect(parses({ events: [{ ...event, function: "plumbing" }] })).toBe(true);
  });

  it("accepts a string the code will drop, so one bad event does not waste the answer", () => {
    expect(parses({ events: [{ ...event, kind: "bankruptcy" }] })).toBe(true);
    expect(parses({ events: [{ ...event, detail: "scale_huge" }] })).toBe(true);
    expect(parses({ events: [{ ...event, occurredOn: "last Tuesday" }] })).toBe(
      true,
    );
    expect(
      parses({ events: [{ ...event, sourceUrl: "not an address" }] }),
    ).toBe(true);
    expect(
      parses({
        events: [
          {
            ...event,
            company: { domain: "x".repeat(300), name: "y".repeat(300) },
          },
        ],
      }),
    ).toBe(true);
  });

  it("accepts the most events the schema allows and no more", () => {
    expect(marketNewsResearchLimits.eventsMaximum).toBe(20);
    expect(parses({ events: Array.from({ length: 20 }, () => event) })).toBe(
      true,
    );
    expect(parses({ events: Array.from({ length: 21 }, () => event) })).toBe(
      false,
    );
  });
});

type SchemaNode = Readonly<Record<string, unknown>>;

function objectNodes(node: unknown, found: SchemaNode[] = []): SchemaNode[] {
  if (Array.isArray(node)) {
    for (const entry of node) objectNodes(entry, found);
  } else if (typeof node === "object" && node !== null) {
    const record = node as SchemaNode;
    if (record.type === "object") found.push(record);
    for (const value of Object.values(record)) objectNodes(value, found);
  }
  return found;
}

const eventProperties =
  marketNewsResearchJsonSchema.properties.events.items.properties;

describe("marketNewsResearchJsonSchema", () => {
  it("is strict: every object closes and requires every key", () => {
    const objects = objectNodes(marketNewsResearchJsonSchema);
    expect(objects).toHaveLength(3);
    for (const node of objects) {
      expect(node.additionalProperties).toBe(false);
      expect([...(node.required as string[])].sort()).toEqual(
        Object.keys(node.properties as object).sort(),
      );
    }
  });

  it("uses no keyword OpenAI strict mode drops or a nullable array", () => {
    const text = JSON.stringify(marketNewsResearchJsonSchema);
    expect(text).not.toContain("uniqueItems");
    expect(text).not.toContain('["array","null"]');
    expect(text).not.toContain('"oneOf"');
  });

  it("states the same limits as the contract", () => {
    const limits = marketNewsResearchLimits;
    expect(marketNewsResearchJsonSchema.properties.events.maxItems).toBe(
      limits.eventsMaximum,
    );
    expect(eventProperties.company.properties.name.maxLength).toBe(
      limits.nameLength,
    );
    expect(eventProperties.company.properties.domain.maxLength).toBe(
      limits.domainLength,
    );
    expect(eventProperties.sourceUrl.maxLength).toBe(limits.urlLength);
    expect(limits).toEqual({
      domainLength: 253,
      eventsMaximum: 20,
      nameLength: 200,
      urlLength: 2_048,
    });
  });

  it("lists the kinds and details the domain maps to a strength", () => {
    expect(eventProperties.kind.enum).toEqual([...marketNewsResearchKinds]);
    expect(eventProperties.detail.enum).toEqual([...marketNewsResearchDetails]);
    for (const [kind, details] of Object.entries(marketNewsDetailStrengths)) {
      expect(eventProperties.kind.enum).toContain(kind);
      for (const detail of Object.keys(details)) {
        expect(eventProperties.detail.enum).toContain(detail);
      }
    }
  });

  it("asks for a function from the role list without other, or null", () => {
    expect(eventProperties.function.anyOf).toEqual([
      { enum: [...marketNewsFunctionKeys], type: "string" },
      { type: "null" },
    ]);
    expect(eventProperties.function.anyOf[0]?.enum).not.toContain("other");
    expect(
      marketNewsResearchJsonSchema.properties.events.items.required,
    ).toEqual([
      "kind",
      "company",
      "occurredOn",
      "sourceUrl",
      "detail",
      "function",
    ]);
  });

  it("asks for a day by its shape and lets the day be null", () => {
    expect(eventProperties.occurredOn.anyOf).toEqual([
      { pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$", type: "string" },
      { type: "null" },
    ]);
    expect(marketNewsResearchDatePattern.test("2026-11-10")).toBe(true);
    expect(marketNewsResearchDatePattern.test("2026-1-10")).toBe(false);
    expect(marketNewsResearchDatePattern.test("2026-11-10T00:00:00Z")).toBe(
      false,
    );
    expect(eventProperties.company.properties.domain.type).toEqual([
      "string",
      "null",
    ]);
  });

  it("names no field for a person, a title, a quote or a summary", () => {
    expect(Object.keys(eventProperties).sort()).toEqual([
      "company",
      "detail",
      "function",
      "kind",
      "occurredOn",
      "sourceUrl",
    ]);
    expect(Object.keys(eventProperties.company.properties).sort()).toEqual([
      "domain",
      "name",
    ]);
    expect(Object.keys(marketNewsResearchJsonSchema.properties)).toEqual([
      "events",
    ]);
  });

  it("describes an answer the contract reads whole", () => {
    expect(Object.keys(marketNewsResearchJsonSchema.properties).sort()).toEqual(
      Object.keys(answer).sort(),
    );
    expect(Object.keys(eventProperties).sort()).toEqual(
      Object.keys(event).sort(),
    );
    expect(eventProperties.kind.enum).toContain(event.kind);
    expect(eventProperties.detail.enum).toContain(event.detail);
    expect(
      new RegExp(
        marketNewsResearchJsonSchema.properties.events.items.properties
          .occurredOn.anyOf[0].pattern,
        "u",
      ).test(event.occurredOn),
    ).toBe(true);
  });
});
