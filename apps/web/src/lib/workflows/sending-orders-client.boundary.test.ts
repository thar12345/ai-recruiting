// @vitest-environment node

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The web deployable must never hold the provider key, and the internal
 * service token it does hold may be read only in the three reviewed server-only
 * clients for sending orders, Strategy pool-size estimates and Strategy
 * indexed-value preflight.
 * These assertions run over the source rather than the build so they fail in
 * the same test run as the code that would break them.
 */

const sourceRoot = path.resolve(__dirname, "../..");
const clientModule = "lib/workflows/sending-orders-client.ts";
const clientModules = [
  clientModule,
  "lib/workflows/strategy-pool-probe-client.ts",
  "lib/workflows/strategy-preflight-client.ts",
];
const testFilePattern = /\.(?:test|spec)\.tsx?$/u;

function productionSources(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "test") continue;
      files.push(...productionSources(entryPath));
    } else if (
      /\.tsx?$/u.test(entry.name) &&
      !testFilePattern.test(entry.name)
    ) {
      files.push(entryPath);
    }
  }
  return files;
}

function relative(file: string): string {
  return path.relative(sourceRoot, file).split(path.sep).join("/");
}

const sources = productionSources(sourceRoot).map((file) => ({
  path: relative(file),
  text: readFileSync(file, "utf8"),
}));

describe("the sending-orders boundary", () => {
  it("scans the web source tree", () => {
    expect(sources.map((source) => source.path)).toContain(clientModule);
  });

  it("holds no reference to the provider key anywhere in the web app", () => {
    const offenders = sources
      .filter((source) =>
        /INSTANTLY_API_KEY|instantlyApiKey/u.test(source.text),
      )
      .map((source) => source.path);

    expect(offenders).toEqual([]);
  });

  it("reads the internal service token only in the reviewed server-only clients", () => {
    const readers = sources
      .filter((source) =>
        /internalServiceToken|INTERNAL_SERVICE_TOKEN/u.test(source.text),
      )
      .map((source) => source.path);

    expect(readers).toEqual(clientModules);
  });

  it("guards both clients with the server-only import", () => {
    for (const clientPath of clientModules) {
      const client = sources.find((source) => source.path === clientPath);
      expect(client?.text.startsWith('import "server-only";'), clientPath).toBe(
        true,
      );
    }
  });

  it("is never imported from a Client Component", () => {
    const importers = sources
      .filter(
        (source) =>
          /^\s*["']use client["']/mu.test(source.text) &&
          clientModules.some((clientPath) =>
            source.text.includes(path.basename(clientPath, ".ts")),
          ),
      )
      .map((source) => source.path);

    expect(importers).toEqual([]);
  });
});
