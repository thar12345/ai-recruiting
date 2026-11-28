// @vitest-environment node

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const sourceRoot = fileURLToPath(new URL("../..", import.meta.url));
const v2Roots = [
  path.join(sourceRoot, "app/v2"),
  path.join(sourceRoot, "features/v2"),
];
const messagesFile = path.resolve(sourceRoot, "../messages/en.json");

const allowedPackages = [
  /^react$/u,
  /^next(?:\/.+)?$/u,
  /^next-intl(?:\/server)?$/u,
  /^next-themes$/u,
  /^lucide-react$/u,
  /^@base-ui\/react\/[\w-]+$/u,
  /^class-variance-authority$/u,
  /^zod$/u,
];
const allowedAliases = [
  /^@\/features\/v2\/.+/u,
  /^@\/components\/ui\/.+/u,
  /^@\/components\/product\/(?:provena-mark|theme-menu-group)$/u,
  /^@\/components\/document-title$/u,
  /^@\/design-system\/environment-accent$/u,
  /^@\/lib\/utils$/u,
];
const allowedForTests = [
  /^vitest$/u,
  /^@testing-library\/.+/u,
  /^node:.+/u,
  /^@\/test\/.+/u,
];

// The one place a v2 file may name the backend: it proves the proxy gates /v2.
const proxyGatingTest = path.join(
  sourceRoot,
  "features/v2/route-gating.test.ts",
);
const allowedForProxyGatingTest = [
  /^@\/proxy$/u,
  /^@\/lib\/supabase\/proxy-session$/u,
];

function sourceFiles(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(absolute);
    return /\.(?:ts|tsx)$/u.test(entry.name) ? [absolute] : [];
  });
}

function isTest(file: string): boolean {
  return /\.test\.tsx?$/u.test(file);
}

function specifiers(source: string): readonly string[] {
  return [
    ...source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/gu),
    ...source.matchAll(/vi\.mock\(\s*["']([^"']+)["']/gu),
  ].map((match) => match[1] ?? "");
}

const files = v2Roots.flatMap(sourceFiles);

describe("the /v2 sample-data preview boundary", () => {
  it("scans both v2 folders", () => {
    expect(files.some((file) => file.endsWith("app/v2/layout.tsx"))).toBe(true);
    expect(files.some((file) => file.endsWith("features/v2/fonts.ts"))).toBe(
      true,
    );
  });

  it("imports only the framework, the kit and the shared presentation pieces", () => {
    const violations: string[] = [];

    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const specifier of specifiers(source)) {
        if (specifier.startsWith(".")) {
          const resolved = path.resolve(path.dirname(file), specifier);
          const inside = v2Roots.some((root) => resolved.startsWith(root));
          if (!inside && !(isTest(file) && resolved === messagesFile)) {
            violations.push(`${file}: ${specifier}`);
          }
          continue;
        }
        const allowed = [
          ...allowedPackages,
          ...allowedAliases,
          ...(isTest(file) ? allowedForTests : []),
          ...(file === proxyGatingTest ? allowedForProxyGatingTest : []),
        ];
        if (!allowed.some((pattern) => pattern.test(specifier))) {
          violations.push(`${file}: ${specifier}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("has no server action, server-only module, request or Route Handler", () => {
    const violations: string[] = [];

    for (const file of files) {
      if (/(?:^|\/)route\.tsx?$/u.test(file)) violations.push(`${file}: route`);
      if (isTest(file)) continue;
      const source = readFileSync(file, "utf8");
      if (/["']use server["']/u.test(source)) {
        violations.push(`${file}: use server`);
      }
      if (/server-only/u.test(source)) violations.push(`${file}: server-only`);
      if (/\bfetch\s*\(/u.test(source)) violations.push(`${file}: fetch`);
      if (/\bXMLHttpRequest\b|\bWebSocket\b|\bsendBeacon\b/u.test(source)) {
        violations.push(`${file}: network client`);
      }
    }

    expect(violations).toEqual([]);
  });
});
