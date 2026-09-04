// @vitest-environment node

import { glob, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Two properties the catalogue contract cannot see, because both are lost the
 * moment the file is parsed or read in isolation.
 *
 * A duplicate key survives `JSON.parse` as the last one written, so a copy
 * change can silently disappear into a key that already exists. The check
 * therefore reads the catalogue as text.
 *
 * An orphaned key survives forever: nothing renders it, no test fails, and the
 * next reader treats stale copy as the product's voice. Keys are resolved from
 * the `useTranslations`/`getTranslations` scope of each source file and the
 * `t(...)` calls in it, so a key no screen can reach is reported.
 */

const catalogUrl = new URL("../../messages/en.json", import.meta.url);
const sourceRoot = fileURLToPath(new URL("../", import.meta.url));

function readJsonString(
  source: string,
  openingQuote: number,
): Readonly<{ end: number; value: string }> {
  let value = "";
  let index = openingQuote + 1;
  while (index < source.length) {
    const character = source[index];
    if (character === "\\") {
      value += source.slice(index, index + 2);
      index += 2;
      continue;
    }
    if (character === '"') return { end: index + 1, value };
    value += character;
    index += 1;
  }
  throw new Error("unterminated string in the message catalogue");
}

/**
 * Every key written twice in the same object, as a dotted path. The scan is a
 * minimal JSON walk rather than a line heuristic, so it does not depend on the
 * catalogue staying Prettier-formatted.
 */
function duplicateKeyPaths(source: string): readonly string[] {
  const duplicates: string[] = [];
  const seenPerObject: Set<string>[] = [];
  const path: string[] = [];
  let pendingKey: string | null = null;
  let index = 0;

  while (index < source.length) {
    const character = source[index];
    if (character === '"') {
      const { end, value } = readJsonString(source, index);
      let after = end;
      while (after < source.length && /\s/u.test(source[after] ?? "")) {
        after += 1;
      }
      const current = seenPerObject.at(-1);
      if (source[after] === ":" && current !== undefined) {
        if (current.has(value)) duplicates.push([...path, value].join("."));
        current.add(value);
        pendingKey = value;
      }
      index = end;
      continue;
    }
    if (character === "{") {
      if (pendingKey !== null) path.push(pendingKey);
      seenPerObject.push(new Set());
      pendingKey = null;
      index += 1;
      continue;
    }
    if (character === "}") {
      seenPerObject.pop();
      path.pop();
      pendingKey = null;
      index += 1;
      continue;
    }
    if (character === ",") pendingKey = null;
    index += 1;
  }

  return duplicates;
}

function leafPaths(node: unknown, prefix: string, out: string[]): string[] {
  if (typeof node !== "object" || node === null) return out;
  for (const [key, value] of Object.entries(node)) {
    const path = prefix === "" ? key : `${prefix}.${key}`;
    if (typeof value === "string") out.push(path);
    else leafPaths(value, path, out);
  }
  return out;
}

/**
 * A template key such as `states.${state}` matches every key under that
 * prefix. The interpolation is widened to `.+` rather than one segment because
 * a lookup table can resolve to a nested path, and a check that reports a
 * reachable key as dead is worse than one that misses a dead key.
 */
function keyPatternToRegExp(key: string): RegExp {
  const body = key
    .split(/\$\{[^}]*\}/u)
    .map((chunk) => chunk.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
    .join(".+");
  return new RegExp(`^${body}$`, "u");
}

const scopePattern = /(?:useTranslations|getTranslations)\(\s*"([^"]*)"\s*\)/gu;
const keyCallPattern =
  /(?<![\w$.])t(?:\.(?:has|markup|raw|rich))?\(\s*(?:"([^"]*)"|`([^`]*)`)/gu;
const computedKeyCallPattern =
  /(?<![\w$.])t(?:\.(?:has|markup|raw|rich))?\(\s*[A-Za-z_$]/u;
const stringLiteralPattern = /"([^"\n]*)"/gu;

type Matcher = Readonly<{ scope: string; matches: (key: string) => boolean }>;

async function readSourceFiles(): Promise<readonly string[]> {
  const sources: string[] = [];
  for await (const file of glob(`${sourceRoot}**/*.{ts,tsx}`)) {
    // Tests and test utilities read the catalogue to build fixtures; copy that
    // only a test reaches is still copy the product never renders.
    if (/\.test\.tsx?$/u.test(file) || file.includes("/test/")) continue;
    sources.push(await readFile(file, "utf8"));
  }
  return sources;
}

async function collectMatchers(): Promise<readonly Matcher[]> {
  const sources = await readSourceFiles();
  // A key can be held in a lookup table, a `labelKey` field, or a registry the
  // rendering file imports, so a scope that resolves a key at runtime is
  // matched against every literal the app writes rather than none.
  const everyLiteral = sources.flatMap((text) =>
    [...text.matchAll(stringLiteralPattern)].map((match) => match[1] ?? ""),
  );

  const matchers: Matcher[] = [];
  for (const text of sources) {
    const scopes = [...text.matchAll(scopePattern)].flatMap((match) =>
      match[1] === undefined ? [] : [match[1]],
    );
    if (scopes.length === 0) continue;

    const keys: { matches: (key: string) => boolean }[] = [];
    for (const match of text.matchAll(keyCallPattern)) {
      const literal = match[1];
      if (literal !== undefined) {
        keys.push({ matches: (key) => key === literal });
        continue;
      }
      const pattern = keyPatternToRegExp(match[2] ?? "");
      keys.push({ matches: (key) => pattern.test(key) });
    }
    if (computedKeyCallPattern.test(text)) {
      const pool = new Set(everyLiteral);
      keys.push({ matches: (key) => pool.has(key) });
    }

    for (const scope of scopes) {
      for (const key of keys) matchers.push({ scope, matches: key.matches });
    }
  }
  return matchers;
}

/**
 * `global-error.tsx` renders without the provider tree, so its copy is read
 * from the catalogue as a typed object rather than through `useTranslations`.
 */
const directlyReadNamespaces = Object.freeze(["AppState.globalError"]);

describe("message catalogue usage", () => {
  it("writes every message key once", async () => {
    expect(duplicateKeyPaths(await readFile(catalogUrl, "utf8"))).toEqual([]);
  });

  it("renders every message somewhere in the app", async () => {
    const catalog: unknown = JSON.parse(await readFile(catalogUrl, "utf8"));
    const matchers = await collectMatchers();

    const orphans = leafPaths(catalog, "", []).filter((leaf) => {
      if (
        directlyReadNamespaces.some((namespace) =>
          leaf.startsWith(`${namespace}.`),
        )
      ) {
        return false;
      }
      return !matchers.some((matcher) => {
        if (!leaf.startsWith(`${matcher.scope}.`)) return false;
        return matcher.matches(leaf.slice(matcher.scope.length + 1));
      });
    });

    expect(orphans).toEqual([]);
  });
});
