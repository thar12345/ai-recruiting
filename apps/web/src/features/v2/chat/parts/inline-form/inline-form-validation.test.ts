// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  inlineFormCompanySample,
  inlineFormSample,
} from "@/features/v2/sample-data/chat/inline-form";

import {
  firstInvalidKey,
  submittedInlineFormValues,
  validateInlineForm,
} from "./inline-form-validation";
import { inlineFormSchema } from "./schema";

const role = {
  roleTitle: "Founding Designer",
  company: "String",
  hiringManager: "",
  location: "",
};

describe("validateInlineForm for a role", () => {
  it("accepts a title and a known company", () => {
    expect(validateInlineForm(inlineFormSample, role)).toEqual({});
  });

  it("asks for a blank title, and a title of spaces", () => {
    expect(
      validateInlineForm(inlineFormSample, { ...role, roleTitle: "" }),
    ).toEqual({ roleTitle: "required" });
    expect(
      validateInlineForm(inlineFormSample, { ...role, roleTitle: "   " }),
    ).toEqual({ roleTitle: "required" });
  });

  it("asks for a blank company", () => {
    expect(
      validateInlineForm(inlineFormSample, { ...role, company: " " }),
    ).toEqual({ company: "required" });
  });

  it("accepts a company that is not a sample company, in any case", () => {
    expect(
      validateInlineForm(inlineFormSample, {
        ...role,
        company: "Juniper Labs",
      }),
    ).toEqual({});
    expect(
      validateInlineForm(inlineFormSample, { ...role, company: "hARBOR" }),
    ).toEqual({});
  });

  it("reports the first failing field in payload order", () => {
    const errors = validateInlineForm(inlineFormSample, {
      ...role,
      roleTitle: "",
      company: "",
    });

    expect(firstInvalidKey(inlineFormSample, errors)).toBe("roleTitle");
  });

  it("only asks for any other required field to be filled", () => {
    const strict = inlineFormSchema.parse({
      ...inlineFormSample,
      fields: inlineFormSample.fields.map((field) =>
        field.key === "location" ? { ...field, required: true } : field,
      ),
    });

    expect(validateInlineForm(strict, role)).toEqual({ location: "required" });
    expect(validateInlineForm(strict, { ...role, location: "Remote" })).toEqual(
      {},
    );
  });
});

describe("validateInlineForm for a company", () => {
  it("accepts a name with no website", () => {
    expect(
      validateInlineForm(inlineFormCompanySample, {
        name: "Juniper Labs",
        domain: "",
      }),
    ).toEqual({});
  });

  it("asks for a blank name", () => {
    expect(
      validateInlineForm(inlineFormCompanySample, { name: "  ", domain: "" }),
    ).toEqual({ name: "required" });
  });

  it("rejects a website that is not a hostname", () => {
    for (const domain of [
      "juniper",
      "https://juniper.example",
      "a b.example",
    ]) {
      expect(
        validateInlineForm(inlineFormCompanySample, {
          name: "Juniper Labs",
          domain,
        }),
        domain,
      ).toEqual({ domain: "invalid" });
    }
  });

  it("accepts a hostname", () => {
    expect(
      validateInlineForm(inlineFormCompanySample, {
        name: "Juniper Labs",
        domain: "juniper.example",
      }),
    ).toEqual({});
  });
});

describe("submittedInlineFormValues", () => {
  it("trims, and spells a known company as the sample does", () => {
    expect(
      submittedInlineFormValues(inlineFormSample, {
        ...role,
        roleTitle: "  Founding Designer ",
        company: " harbor ",
      }),
    ).toEqual({ ...role, company: "Harbor" });
  });
});
