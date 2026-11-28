import { describe, expect, it } from "vitest";

import {
  outreachVariables,
  sampleOutreachTemplates,
  type OutreachVariable,
} from "./outreach";
import { sampleRoles } from "./shared";

const tokenPattern = /\{([A-Za-z]+)\}/gu;

describe("the /v2 outreach sample data", () => {
  it("gives every template a role that exists, once", () => {
    const roleIds = new Set<string>(sampleRoles.map(({ id }) => id));
    const templateIds = sampleOutreachTemplates.map(({ id }) => id);

    for (const id of templateIds) expect(roleIds.has(id), id).toBe(true);
    expect(new Set(templateIds).size).toBe(templateIds.length);
  });

  it("uses only known variables in step subjects and bodies", () => {
    const known = new Set<string>(outreachVariables);

    for (const template of sampleOutreachTemplates) {
      for (const step of template.steps) {
        const text = [step.subject, ...step.body].join("\n");

        for (const [, name] of text.matchAll(tokenPattern)) {
          expect(known.has(name ?? ""), `${step.id}: ${name}`).toBe(true);
        }
      }
    }
  });

  it("uses the personalised line and the sender in the templates", () => {
    const used = new Set<OutreachVariable>();

    for (const template of sampleOutreachTemplates) {
      for (const step of template.steps) {
        for (const [, name] of [step.subject, ...step.body]
          .join("\n")
          .matchAll(tokenPattern)) {
          used.add(name as OutreachVariable);
        }
      }
    }

    expect(used.has("ai")).toBe(true);
    expect(used.has("sender")).toBe(true);
  });

  it("keeps the first step immediate and every id unique", () => {
    const stepIds: string[] = [];

    for (const template of sampleOutreachTemplates) {
      expect(template.steps[0]?.waitDays).toBe(0);
      stepIds.push(...template.steps.map(({ id }) => id));
    }

    expect(new Set(stepIds).size).toBe(stepIds.length);
  });

  it("has an awaiting template with nothing held, and one held message on Founding Engineer", () => {
    const byId = Object.fromEntries(
      sampleOutreachTemplates.map((template) => [template.id, template]),
    );

    expect(byId["ae"]?.status).toBe("awaiting");
    expect(byId["ae"]?.held).toEqual([]);
    expect(byId["fe"]?.status).toBe("approved");
    expect(byId["fe"]?.held).toHaveLength(1);
    expect(byId["hod"]?.status).toBe("approved");
    expect(byId["hod"]?.held).toEqual([]);
  });

  it("gives every template a candidate to preview", () => {
    for (const template of sampleOutreachTemplates) {
      expect(template.candidates.length, template.id).toBeGreaterThan(0);
    }
  });
});
