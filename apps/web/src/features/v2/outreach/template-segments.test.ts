import { describe, expect, it } from "vitest";

import type { OutreachVariable } from "../sample-data/outreach";
import { fillTemplate, parseSegments } from "./template-segments";

const values: Record<OutreachVariable, string> = {
  first: "Maya",
  full: "Maya Brooks",
  candidateCompany: "Ledgerline",
  role: "Account Executive",
  company: "Northwind",
  sender: "Your Name",
  ai: "A personal line.",
};

describe("parseSegments", () => {
  it("splits text from its variables in order", () => {
    expect(parseSegments("Hi {first}, about {role}.")).toEqual([
      { kind: "text", text: "Hi " },
      { kind: "variable", variable: "first" },
      { kind: "text", text: ", about " },
      { kind: "variable", variable: "role" },
      { kind: "text", text: "." },
    ]);
  });

  it("reads camel-case variable names", () => {
    expect(parseSegments("{candidateCompany}")).toEqual([
      { kind: "variable", variable: "candidateCompany" },
    ]);
  });

  it("keeps an unknown token as literal text", () => {
    expect(parseSegments("Hello {unknown}")).toEqual([
      { kind: "text", text: "Hello " },
      { kind: "text", text: "{unknown}" },
    ]);
  });

  it("returns nothing for empty text", () => {
    expect(parseSegments("")).toEqual([]);
  });
});

describe("fillTemplate", () => {
  it("fills every known variable", () => {
    expect(fillTemplate("Hi {first} at {candidateCompany}", values)).toBe(
      "Hi Maya at Ledgerline",
    );
  });

  it("fills a variable that appears twice", () => {
    expect(fillTemplate("{company} and {company}", values)).toBe(
      "Northwind and Northwind",
    );
  });

  it("leaves an unknown token as written", () => {
    expect(fillTemplate("Hi {first} {nope}", values)).toBe("Hi Maya {nope}");
  });
});
