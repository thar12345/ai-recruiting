// @vitest-environment node

import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { environmentAccent } from "@/design-system/environment-accent";

describe("environmentAccent", () => {
  it.each([
    ["production", "production"],
    ["staging", "staging"],
    ["local", "local"],
    ["test", "local"],
    ["preview", undefined],
    ["", undefined],
    [undefined, undefined],
  ] as const)("gives %s the %s accent", (appEnv, accent) => {
    expect(environmentAccent(appEnv)).toBe(accent);
  });

  it("styles every non-staging accent in globals.css", async () => {
    const css = await readFile(
      new URL("../app/globals.css", import.meta.url),
      "utf8",
    );

    for (const accent of ["production", "local"]) {
      expect(css).toContain(`:root[data-environment-accent="${accent}"] {`);
      expect(css).toContain(
        `:root.dark[data-environment-accent="${accent}"] {`,
      );
    }
    expect(css).not.toContain('data-environment-accent="staging"');
  });
});
