// @vitest-environment node

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import messages from "../../../messages/en.json";

import {
  fillLandingTemplate,
  homeLandingMessageKeys,
  intelligenceLandingMessageKeys,
  landingTemplatePlaceholders,
} from "./landing-pages";

const landingDirectory = fileURLToPath(
  new URL("../../../../../landing-page/", import.meta.url),
);

const pages = [
  {
    template: "index.html",
    keys: homeLandingMessageKeys,
    catalog: messages.Product.Landing,
  },
  {
    template: "intelligence/index.html",
    keys: intelligenceLandingMessageKeys,
    catalog: messages.Product.IntelligenceLanding,
  },
] as const;

describe("landing templates", () => {
  it.each(pages)(
    "fills every placeholder in $template from its own namespace",
    async ({ template, keys, catalog }) => {
      const source = await readFile(`${landingDirectory}${template}`, "utf8");

      expect([...landingTemplatePlaceholders(source)].sort()).toEqual(
        [...keys].sort(),
      );
      expect(Object.keys(catalog).sort()).toEqual([...keys].sort());
      expect(fillLandingTemplate(source, catalog)).not.toMatch(/\{\{\w+\}\}/u);
    },
  );

  it("escapes messages before placing them in HTML", () => {
    expect(
      fillLandingTemplate('<p title="{{label}}">{{label}}</p>', {
        label: `Fit & "ready" <now>`,
      }),
    ).toBe(
      '<p title="Fit &amp; &quot;ready&quot; &lt;now&gt;">Fit &amp; &quot;ready&quot; &lt;now&gt;</p>',
    );
  });

  it("refuses a placeholder that has no message", () => {
    expect(() =>
      fillLandingTemplate("<h1>{{missing}}</h1>", { present: "Provena" }),
    ).toThrow("Landing template placeholder has no message: missing");
    expect(() => fillLandingTemplate("{{toString}}", {})).toThrow(
      "Landing template placeholder has no message: toString",
    );
  });
});

describe("landing file tracing", () => {
  it("ships every landing file the routes read with the server build", async () => {
    // The routes read these files through a runtime path the build cannot
    // trace, so `outputFileTracingIncludes` must name each one or a deployed
    // function answers ENOENT.
    const config = await readFile(
      fileURLToPath(new URL("../../../next.config.ts", import.meta.url)),
      "utf8",
    );
    for (const file of [
      '"/": ["../../landing-page/index.html"]',
      '"/intelligence": ["../../landing-page/intelligence/index.html"]',
      '"../../landing-page/site.js"',
      '"../../landing-page/styles.css"',
      '"../../landing-page/intelligence/site.js"',
      '"../../landing-page/intelligence/styles.css"',
      '"../../landing-page/assets/*"',
    ]) {
      expect(config).toContain(file);
    }
  });
});
