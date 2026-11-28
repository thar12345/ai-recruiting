// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  inlineFormCompanySample,
  inlineFormHarborSample,
  inlineFormSample,
} from "@/features/v2/sample-data/chat/inline-form";

import { inlineFormSchema } from "./schema";

const field = (key: string, required = true) => ({
  key,
  label: key,
  required,
});

function roleForm(fields: readonly object[]) {
  return {
    intent: "draftRole",
    title: "New role",
    fields,
    submitLabel: "Create role",
    proposalId: "inline-form.create-role",
  };
}

describe("inlineFormSchema", () => {
  it("accepts the three sample forms", () => {
    for (const sample of [
      inlineFormSample,
      inlineFormHarborSample,
      inlineFormCompanySample,
    ]) {
      expect(inlineFormSchema.safeParse(sample).success).toBe(true);
    }
  });

  it("rejects duplicate field keys", () => {
    expect(
      inlineFormSchema.safeParse(
        roleForm([field("roleTitle"), field("company"), field("company")]),
      ).success,
    ).toBe(false);
  });

  it.each([
    ["no role title", [field("company")]],
    ["an optional role title", [field("roleTitle", false), field("company")]],
    ["no company", [field("roleTitle")]],
    ["an optional company", [field("roleTitle"), field("company", false)]],
  ])("rejects a role form with %s", (_name, fields) => {
    expect(inlineFormSchema.safeParse(roleForm(fields)).success).toBe(false);
  });

  it("rejects a company form whose name is missing or optional", () => {
    const company = (fields: readonly object[]) => ({
      ...inlineFormCompanySample,
      fields,
    });

    expect(
      inlineFormSchema.safeParse(company([field("domain", false)])).success,
    ).toBe(false);
    expect(
      inlineFormSchema.safeParse(company([field("name", false)])).success,
    ).toBe(false);
  });

  it("rejects a key the intent does not know and an unknown intent", () => {
    expect(
      inlineFormSchema.safeParse(
        roleForm([field("roleTitle"), field("company"), field("domain")]),
      ).success,
    ).toBe(false);
    expect(
      inlineFormSchema.safeParse({ ...inlineFormSample, intent: "other" })
        .success,
    ).toBe(false);
  });

  it("requires a proposal id", () => {
    expect(
      inlineFormSchema.safeParse({ ...inlineFormSample, proposalId: " " })
        .success,
    ).toBe(false);
  });
});
