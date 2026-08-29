// @vitest-environment node

import { readFile, readdir } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { validateCatalogContract } from "@/i18n/catalog-contract";
import { defaultLocale, locales } from "@/i18n/config";

const messageDirectory = new URL("../../messages/", import.meta.url);

async function readCatalogs(): Promise<Record<string, unknown>> {
  const fileNames = (await readdir(messageDirectory))
    .filter((fileName) => fileName.endsWith(".json"))
    .sort();
  const discoveredLocales = fileNames.map((fileName) =>
    fileName.replace(/\.json$/, ""),
  );

  expect(discoveredLocales).toEqual([...locales].sort());

  const catalogs = await Promise.all(
    fileNames.map(async (fileName) => {
      const source = await readFile(
        new URL(fileName, messageDirectory),
        "utf8",
      );

      return [fileName.replace(/\.json$/, ""), JSON.parse(source)] as const;
    }),
  );

  return Object.fromEntries(catalogs);
}

describe("message catalog contract", () => {
  it("keeps every configured catalog complete and ICU-compatible", async () => {
    expect(
      validateCatalogContract(defaultLocale, await readCatalogs()),
    ).toEqual([]);
  });

  it("accepts translated text and locale-specific plural categories", () => {
    const errors = validateCatalogContract("en", {
      en: {
        greeting: "Hello {name}",
        count: "{count, plural, one {# item} other {# items}}",
      },
      ru: {
        greeting: "Привет, {name}",
        count:
          "{count, plural, one {# элемент} few {# элемента} many {# элементов} other {# элемента}}",
      },
    });

    expect(errors).toEqual([]);
  });

  it.each(["", "contains.dot", "__proto__", "constructor", "prototype"])(
    "rejects the unsafe key segment %j without flattening collisions",
    (key) => {
      const reference = Object.fromEntries([
        ["safe", "Safe"],
        [key, "Unsafe"],
      ]);
      const errors = validateCatalogContract("en", {
        en: reference,
        fr: { safe: "Sûr" },
      });

      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("invalid message key segment");
    },
  );

  it("rejects plural categories that the catalog locale cannot reach", () => {
    const errors = validateCatalogContract("en", {
      en: {
        message: "{count, plural, one {# item} other {# items}}",
      },
      fr: {
        message:
          "{count, plural, one {# élément} few {# éléments} other {# éléments}}",
      },
    });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("unsupported cardinal plural categories (few)");
  });

  it("returns a diagnostic instead of throwing for an invalid plural locale", () => {
    const catalogs = {
      en: {
        message: "{count, plural, one {# item} other {# items}}",
      },
      not_a_locale: {
        message: "{count, plural, one {# item} other {# items}}",
      },
    };

    expect(() => validateCatalogContract("en", catalogs)).not.toThrow();

    const errors = validateCatalogContract("en", catalogs);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("locale cannot be used for plural rules");
  });

  it.each([
    {
      name: "a missing key",
      reference: { message: "Message", keep: "Keep" },
      candidate: { keep: "Conserver" },
      expected: "message is missing",
    },
    {
      name: "an extra key",
      candidate: { message: "Message", extra: "Supplémentaire" },
      expected: "unexpected message",
    },
    {
      name: "a non-string leaf",
      candidate: { message: 42 },
      expected: "received number",
    },
    {
      name: "an empty message",
      candidate: { message: "   " },
      expected: "messages must not be empty",
    },
    {
      name: "invalid ICU syntax",
      candidate: { message: "{count, plural, one {Un}}" },
      expected: "invalid ICU message",
    },
    {
      name: "a renamed argument",
      reference: { message: "Hello {name}" },
      candidate: { message: "Bonjour {nom}" },
      expected: "Missing variable name",
    },
    {
      name: "a changed argument type",
      reference: { message: "Total: {count, number}" },
      candidate: { message: "Total: {count, date}" },
      expected: "conflicting types",
    },
    {
      name: "a changed number skeleton",
      reference: { message: "Total: {value, number, ::currency/USD}" },
      candidate: { message: "Total: {value, number, ::currency/EUR}" },
      expected: "control flow differs",
    },
    {
      name: "a changed date style",
      reference: { message: "Date: {value, date, short}" },
      candidate: { message: "Date : {value, date, long}" },
      expected: "control flow differs",
    },
    {
      name: "a dropped rich-text tag",
      reference: { message: "Read <strong>{name}</strong>" },
      candidate: { message: "Lire {name}" },
      expected: "Different number of variables",
    },
    {
      name: "cardinal-to-ordinal drift",
      reference: {
        message: "{count, plural, other {# items}}",
      },
      candidate: {
        message: "{count, selectordinal, other {#e}}",
      },
      expected: "control flow differs",
    },
    {
      name: "changed select options",
      reference: {
        message:
          "{state, select, ready {Ready} waiting {Waiting} other {Unknown}}",
      },
      candidate: {
        message: "{state, select, ready {Prêt} other {Inconnu}}",
      },
      expected: "control flow differs",
    },
    {
      name: "changed exact plural selectors",
      reference: {
        message: "{count, plural, =0 {None} other {# items}}",
      },
      candidate: {
        message: "{count, plural, =1 {Un} other {# éléments}}",
      },
      expected: "control flow differs",
    },
    {
      name: "a duplicate plural occurrence",
      reference: {
        message:
          "{count, plural, one {One} other {Many}} / {count, plural, one {One} other {Many}}",
      },
      candidate: {
        message: "{count, plural, one {Un} other {Plusieurs}}",
      },
      expected: "control flow differs",
    },
    {
      name: "a duplicate rich-text tag",
      reference: {
        message: "<strong>First</strong> <strong>Second</strong>",
      },
      candidate: { message: "<strong>Premier</strong>" },
      expected: "control flow differs",
    },
    {
      name: "changed control nesting",
      reference: {
        message:
          "{count, plural, one {{state, select, ready {Ready} other {Waiting}}} other {Many}}",
      },
      candidate: {
        message:
          "{count, plural, one {Un} other {Plusieurs}} {state, select, ready {Prêt} other {En attente}}",
      },
      expected: "control flow differs",
    },
    {
      name: "an argument moved outside its rich-text tag",
      reference: { message: "<strong>{name}</strong>" },
      candidate: { message: "<strong></strong>{name}" },
      expected: "control flow differs",
    },
    {
      name: "an argument moved into one select branch",
      reference: {
        message: "{name} {state, select, ready {Ready} other {Waiting}}",
      },
      candidate: {
        message: "{state, select, ready {{name} Prêt} other {En attente}}",
      },
      expected: "control flow differs",
    },
    {
      name: "a nested control moved between shared plural categories",
      reference: {
        message:
          "{count, plural, one {{state, select, ready {Ready} other {Waiting}}} other {Many}}",
      },
      candidate: {
        message:
          "{count, plural, one {Un} other {{state, select, ready {Prêt} other {En attente}}}}",
      },
      expected: "control flow differs",
    },
  ])("rejects $name", ({ candidate, expected, reference }) => {
    const errors = validateCatalogContract("en", {
      en: reference ?? { message: "Message" },
      fr: candidate,
    });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(expected);
  });
});
