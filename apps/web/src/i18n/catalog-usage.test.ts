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
 * translator calls bound from those scopes, so a key no screen can reach is
 * reported.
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
const translatorBindingPattern =
  /const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*"([^"]*)"\s*\)/gu;
const stringLiteralPattern = /"([^"\n]*)"/gu;

type Matcher = Readonly<{ scope: string; matches: (key: string) => boolean }>;

function keyMatchersFor(
  text: string,
  translator: string,
  everyLiteral: readonly string[],
): readonly Pick<Matcher, "matches">[] {
  const escapedTranslator = translator.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const keyCallPattern = new RegExp(
    "(?<![\\w$.])" +
      escapedTranslator +
      '(?:\\.(?:has|markup|raw|rich))?\\(\\s*(?:"([^"\\n]*)"|`([^`]*)`)',
    "gu",
  );
  const computedKeyCallPattern = new RegExp(
    "(?<![\\w$.])" +
      escapedTranslator +
      "(?:\\.(?:has|markup|raw|rich))?\\(\\s*[A-Za-z_$]",
    "u",
  );
  const keys: Pick<Matcher, "matches">[] = [];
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
  return keys;
}

async function readSourceFiles(): Promise<readonly string[]> {
  const files: string[] = [];
  for await (const file of glob(`${sourceRoot}**/*.{ts,tsx}`)) {
    // Tests and test utilities read the catalogue to build fixtures; copy that
    // only a test reaches is still copy the product never renders.
    if (/\.test\.tsx?$/u.test(file) || file.includes("/test/")) continue;
    files.push(file);
  }
  const sources: string[] = [];
  // Bound open files without serializing every disk read behind the previous
  // one; CI scheduling latency otherwise grows with the entire source tree.
  for (let offset = 0; offset < files.length; offset += 16) {
    sources.push(
      ...(await Promise.all(
        files.slice(offset, offset + 16).map((file) => readFile(file, "utf8")),
      )),
    );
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

    const keys = keyMatchersFor(text, "t", everyLiteral);
    for (const scope of scopes) {
      for (const key of keys) matchers.push({ scope, matches: key.matches });
    }
    for (const binding of text.matchAll(translatorBindingPattern)) {
      const translator = binding[1];
      const scope = binding[2];
      if (
        translator === undefined ||
        scope === undefined ||
        translator === "t"
      ) {
        continue;
      }
      for (const key of keyMatchersFor(text, translator, everyLiteral)) {
        matchers.push({ scope, matches: key.matches });
      }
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
    const matchersByScope = new Map<string, Matcher[]>();
    for (const matcher of matchers) {
      const scoped = matchersByScope.get(matcher.scope);
      if (scoped === undefined) matchersByScope.set(matcher.scope, [matcher]);
      else scoped.push(matcher);
    }

    const orphans = leafPaths(catalog, "", []).filter((leaf) => {
      if (
        directlyReadNamespaces.some((namespace) =>
          leaf.startsWith(`${namespace}.`),
        )
      ) {
        return false;
      }
      // Only scopes ending at a dot in this leaf can match its prefix. Keep
      // every matcher within those scopes without scanning unrelated scopes
      // again for every catalogue leaf.
      for (
        let boundary = leaf.indexOf(".");
        boundary !== -1;
        boundary = leaf.indexOf(".", boundary + 1)
      ) {
        const scoped = matchersByScope.get(leaf.slice(0, boundary));
        if (
          scoped?.some((matcher) => matcher.matches(leaf.slice(boundary + 1)))
        )
          return false;
      }
      return true;
    });

    expect(orphans).toEqual([]);
  });
});
