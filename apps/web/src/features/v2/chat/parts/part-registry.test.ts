// @vitest-environment node

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { sampleCompanies, sampleRoles } from "@/features/v2/sample-data/shared";

import { v2ChatPartKinds } from "./kinds";
import { v2ChatPartRegistry } from "./part-registry";
import { v2ChatPartSchemas } from "./part-schemas";
import { companyIdSchema, roleIdSchema } from "./shared-schemas";

const partsDirectory = fileURLToPath(new URL(".", import.meta.url));
const slugs = v2ChatPartKinds.map(({ slug }) => slug);

function camelCase(slug: string): string {
  return slug.replace(/-([a-z])/gu, (_, letter: string) =>
    letter.toUpperCase(),
  );
}

describe("the chat part contract", () => {
  it("names 26 kinds, and the schema map and registry hold exactly those", () => {
    expect(slugs).toHaveLength(26);
    expect(new Set(slugs).size).toBe(26);
    expect(Object.keys(v2ChatPartSchemas).sort()).toEqual([...slugs].sort());
    expect(Object.keys(v2ChatPartRegistry).sort()).toEqual([...slugs].sort());
  });

  it("uses a kebab-case slug and its camelCase key", () => {
    for (const { key, slug } of v2ChatPartKinds) {
      expect(slug).toMatch(/^[a-z]+(?:-[a-z]+)*$/u);
      expect(key).toBe(camelCase(slug));
    }
  });

  it("gives every kind a folder with a schema, a renderer and a test, and no other folder", () => {
    const folders = readdirSync(partsDirectory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    expect(folders.sort()).toEqual([...slugs].sort());
    for (const slug of slugs) {
      for (const file of [
        "schema.ts",
        `${slug}-part.tsx`,
        `${slug}-part.test.tsx`,
      ]) {
        expect(
          existsSync(path.join(partsDirectory, slug, file)),
          `${slug}/${file}`,
        ).toBe(true);
      }
    }
  });

  it("gives every kind a copy namespace with a label, and no other namespace", () => {
    const parts: Readonly<Record<string, { label?: string }>> =
      englishMessages.V2.Chat.parts;

    expect(Object.keys(parts).sort()).toEqual(
      v2ChatPartKinds.map(({ key }) => key).sort(),
    );
    for (const { key } of v2ChatPartKinds) {
      expect(parts[key]?.label, key).toEqual(expect.any(String));
    }
  });

  it("keeps the role and company ids in step with the sample records", () => {
    expect([...roleIdSchema.options].sort()).toEqual(
      sampleRoles.map(({ id }) => id).sort(),
    );
    expect([...companyIdSchema.options].sort()).toEqual(
      sampleCompanies.map(({ id }) => id).sort(),
    );
  });

  it("gives every kind a loading shape", () => {
    for (const slug of slugs) {
      expect(["line", "card", "list", "chart"]).toContain(
        v2ChatPartRegistry[slug].skeleton,
      );
    }
  });
});
