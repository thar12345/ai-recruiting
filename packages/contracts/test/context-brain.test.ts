import {
  contextBrainCompanySections,
  contextBrainRoleSections,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  companyBrainResearchSectionNames,
  contextBrainItemTextRefusal,
  roleBrainSectionNames,
} from "../src/index.js";

describe("contextBrainItemTextRefusal", () => {
  it.each([
    "Looking for young, energetic engineers",
    "Prefers candidates under 30",
    "The ideal hire is a woman",
    "A 28 year old founder",
  ])("refuses age or gender in %j", (text) => {
    expect(contextBrainItemTextRefusal(text)).toBe("age_or_gender");
  });

  it.each([
    "Send the brief to jane.doe@example.test",
    "Ask on +1 415 555 0132",
    "Profile at https://www.linkedin.com/in/someone",
  ])("refuses contact details in %j", (text) => {
    expect(contextBrainItemTextRefusal(text)).toBe("contact_details");
  });

  it("names age or gender first when a text has both", () => {
    expect(
      contextBrainItemTextRefusal("Young team, mail jane.doe@example.test"),
    ).toBe("age_or_gender");
  });

  it.each([
    "5+ years of experience in logistics software",
    "Series B, 2024",
    "Sells to mid-size logistics firms",
    "Company page at https://www.linkedin.com/company/example",
  ])("passes %j", (text) => {
    expect(contextBrainItemTextRefusal(text)).toBeNull();
  });
});

describe("the Brain section catalogue", () => {
  it("lists the Company Brain research sections without talent sources", () => {
    expect([...contextBrainCompanySections]).toEqual(
      companyBrainResearchSectionNames.filter(
        (name) => name !== "talent_sources",
      ),
    );
  });

  it("lists exactly the Role Brain generation sections", () => {
    expect([...contextBrainRoleSections]).toEqual([...roleBrainSectionNames]);
  });
});
