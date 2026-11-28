// @vitest-environment node

import { describe, expect, it } from "vitest";

import { personaSample } from "@/features/v2/sample-data/chat/persona";

import { resolveV2ChatPart } from "../validate";
import { personaSchema } from "./schema";

const firstVersion = {
  ...personaSample,
  version: 1,
  changes: [],
};

function parts(data: unknown) {
  return resolveV2ChatPart({ kind: "persona", data });
}

describe("personaSchema", () => {
  it("accepts a first version without changes and a later one with them", () => {
    expect(personaSchema.safeParse(firstVersion).success).toBe(true);
    expect(personaSchema.safeParse(personaSample).success).toBe(true);
    expect(parts(personaSample).status).toBe("ok");
  });

  it.each([
    ["version 1 with changes", { ...personaSample, version: 1 }],
    ["version 2 without changes", { ...personaSample, changes: [] }],
    [
      "a change that does not end on the current value",
      {
        ...personaSample,
        changes: [
          { field: "experience", before: "2–6 years", after: "9–12 years" },
        ],
      },
    ],
    [
      "a change that moves nothing",
      {
        ...personaSample,
        changes: [{ field: "tenure", before: "12 months", after: "12 months" }],
      },
    ],
    [
      "a duplicate label",
      {
        ...firstVersion,
        fields: [...personaSample.fields, personaSample.fields[0]],
      },
    ],
    [
      "a duplicate change",
      {
        ...personaSample,
        changes: [
          ...personaSample.changes,
          ...personaSample.changes.slice(0, 1),
        ],
      },
    ],
    [
      "a change to a field the persona does not have",
      {
        ...personaSample,
        fields: personaSample.fields.filter(({ label }) => label !== "tenure"),
        changes: [{ field: "tenure", before: "6 months", after: "12 months" }],
      },
    ],
    [
      "an unknown label code",
      {
        ...firstVersion,
        fields: [{ label: "education", value: "Any" }],
      },
    ],
    ["no fields", { ...firstVersion, fields: [] }],
  ])("renders %s as unsupported", (_name, data) => {
    expect(personaSchema.safeParse(data).success).toBe(false);
    expect(parts(data).status).toBe("unsupported");
  });
});
