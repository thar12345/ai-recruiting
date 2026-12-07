// @vitest-environment node

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { colourBook } from "@/design-system/colour-registry";
import {
  auditColourPolicy,
  type ColourPolicyIssue,
  type ColourPolicySource,
  type ColourRegistrySpecimen,
} from "@/test/policies/colour-policy";

const webRoot = fileURLToPath(new URL("../../../", import.meta.url));
const validRegistry: ColourRegistrySpecimen[] = [
  {
    className: "bg-primary text-primary/80",
    labelKey: "colors.primary",
    tokens: ["--primary"],
  },
];

function makeCss({
  dark = "--primary: oklch(0.8 0.1 200);",
  extra = "",
  light = "--primary: oklch(0.2 0.1 200);",
  theme = "--color-primary: var(--primary);",
}: {
  dark?: string;
  extra?: string;
  light?: string;
  theme?: string;
} = {}) {
  return [
    "@theme inline {",
    "  " + theme,
    "}",
    ":root {",
    "  " + light,
    "  --radius: 0.5rem;",
    "}",
    ".dark {",
    "  " + dark,
    "}",
    "@layer base {",
    "  body { color: var(--primary); }",
    "  .fixture { border: 1px solid var(--primary); }",
    '  .fixture::before { content: \"} ; #fff\"; }',
    "}",
    extra,
  ].join("\n");
}

function auditFixture({
  css = makeCss(),
  files = [],
  registry = validRegistry,
  requireFatalErrorFallback = false,
}: {
  css?: string;
  files?: ColourPolicySource[];
  registry?: ColourRegistrySpecimen[];
  requireFatalErrorFallback?: boolean;
} = {}) {
  return auditColourPolicy({
    files: [
      {
        path: "src/app/globals.css",
        source: css,
      },
      ...files,
    ],
    registry,
    requireFatalErrorFallback,
  });
}

function issueCodes(issues: readonly ColourPolicyIssue[]) {
  return issues.map(({ code }) => code);
}

async function walkFiles(directory: string): Promise<string[]> {
  let entries;

  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      return entry.isDirectory() ? walkFiles(entryPath) : [entryPath];
    }),
  );

  return files.flat();
}

async function readRepositorySources(): Promise<ColourPolicySource[]> {
  const paths = [
    ...(await walkFiles(path.join(webRoot, "src"))),
    ...(await walkFiles(path.join(webRoot, "public"))),
  ].filter((filePath) => /\.(?:css|svg|[cm]?[jt]sx?)$/.test(filePath));

  return Promise.all(
    paths.map(async (filePath) => ({
      path: path.relative(webRoot, filePath).replaceAll(path.sep, "/"),
      source: await readFile(filePath, "utf8"),
    })),
  );
}

describe("semantic colour policy", () => {
  it("accepts mapped tokens, multiline definitions, and non-colour syntax", () => {
    const css = makeCss({
      light: [
        "--primary: color-mix(",
        "  in oklch,",
        "  oklch(0.2 0.1 200),",
        "  oklch(0.4 0.1 200)",
        ");",
      ].join("\n"),
    });
    const source = [
      'const chart = { color: "var(--primary)" };',
      "const imageClass = \"bg-[url('/red.png')]\";",
      "const gradient = css\x60background-image: linear-gradient(" +
        "$" +
        "{angle}deg, var(--primary), var(--primary));\x60;",
      'const href = "/docs#fade";',
      "export const Fixture = ({ className, items }: { className?: string; items: string[] }) => (",
      "  <svg",
      '    className={cn("bg-primary/80 dark:hover:text-primary fill-current",',
      '      "ring-[3px] text-[0.8rem] text-(length:--font-size) rounded-[min(var(--radius),10px)] gap-[--spacing(var(--gap))] [filter:blur(var(--blur-radius))] [background-image:var(--hero-image)]",',
      "      className)}",
      '    fill="currentColor"',
      '    stroke="none"',
      '    aria-describedby="face"',
      '    style={{ "--gap": items.length } as React.CSSProperties}',
      "  />",
      ");",
    ].join("\n");

    expect(
      auditFixture({
        css,
        files: [{ path: "src/fixture.tsx", source }],
      }),
    ).toEqual([]);
  });

  it("accepts valid mapped fallbacks and modern colour functions", () => {
    const theme = [
      "--color-primary: var(--primary);",
      "--color-secondary: var(--secondary);",
    ].join(" ");
    const mode = [
      "--primary: color-mix(in oklch, var(--secondary, red), light-dark(white, black));",
      "--secondary: oklch(0.5 0.1 200);",
    ].join(" ");

    expect(
      auditFixture({
        css: makeCss({ dark: mode, light: mode, theme }),
        registry: [
          ...validRegistry,
          {
            className: "bg-secondary",
            labelKey: "colors.secondary",
            tokens: ["--secondary"],
          },
        ],
      }),
    ).toEqual([]);
  });

  it("accepts structural colours inside compound CSS values", () => {
    expect(
      auditFixture({
        css: makeCss({
          extra: [
            ".safe { border: 1px solid transparent; }",
            ".safe::before { color: currentColor; }",
          ].join("\n"),
        }),
      }),
    ).toEqual([]);
  });

  it("shares audited non-colour custom properties across source types", () => {
    expect(
      auditFixture({
        files: [
          {
            path: "src/shared.css",
            source: ":root { --line-width: 1px; }",
          },
          {
            path: "src/fixture.ts",
            source: [
              'const chart = { border: "var(--line-width) solid currentColor" };',
              "const styles = css\x60border: var(--line-width) solid currentColor;\x60;",
            ].join("\n"),
          },
        ],
      }),
    ).toEqual([]);
  });

  it.each([
    [
      "a gradient configuration position",
      ".unsafe { background-image: linear-gradient(var(--role), var(--primary), var(--primary)); }",
    ],
    [
      "a gradient hint position",
      ".unsafe { background-image: linear-gradient(var(--primary), var(--role), var(--primary)); }",
    ],
  ])("rejects an unresolved custom-property branch in %s", (_, rule) => {
    const issues = auditFixture({
      css: makeCss({
        dark: "--primary: oklch(0.8 0.1 200); --role: var(--runtime-colour);",
        extra: rule,
        light: "--primary: oklch(0.2 0.1 200); --role: 45deg;",
      }),
      files: [
        {
          path: "src/fixture.tsx",
          source:
            'const fixture = <div style={{ "--runtime-colour": value } as React.CSSProperties} />;',
        },
      ],
    });

    expect(issueCodes(issues)).toContain("unmapped-css-token");
  });

  it("accepts mapped and structural colour-property grammar in configuration", () => {
    expect(
      auditFixture({
        files: [
          {
            path: "src/fixture.ts",
            source: [
              'const caret = { caretColor: "var(--primary) auto" };',
              'const scrollbar = { scrollbarColor: "var(--primary) currentColor" };',
              'const borders = { borderColor: "var(--primary) transparent" };',
            ].join("\n"),
          },
        ],
      }),
    ).toEqual([]);
  });

  it("accepts non-colour mode tokens and colourless mixed CSS properties", () => {
    expect(
      auditFixture({
        css: makeCss({
          dark: "--primary: oklch(0.8 0.1 200); --spacing: 0.25rem; --angle: 90deg;",
          extra: [
            '.safe { background-image: url("/hero.png"); }',
            ".safe { --blur-radius: 2px; --focus-shadow: 0 0 0 3px var(--primary); --hero-image: url(/hero.png); }",
            ".safe { background-image: var(--hero-image); box-shadow: var(--focus-shadow); filter: blur(var(--blur-radius)); }",
            ".safe { border-image-source: var(--hero-image); }",
            ".safe { --hint: 50%; --shadow-blur: 2px; }",
            ".safe { background-image: linear-gradient(var(--angle), var(--primary), var(--hint), var(--primary)); }",
            ".safe { filter: drop-shadow(0 0 var(--shadow-blur) var(--primary)); }",
            ".safe { accent-color: auto; caret-color: auto; outline-color: auto; scrollbar-color: auto; }",
            ".safe { caret-color: var(--primary) auto; }",
            "#fff { background-image: url(#red); }",
            '.safe::before { content: "[color:var(--primary)]"; }',
          ].join("\n"),
          light:
            "--primary: oklch(0.2 0.1 200); --spacing: 0.25rem; --focus-shadow: 0 0 0 3px var(--primary); --angle: 45deg;",
        }),
      }),
    ).toEqual([]);
  });

  it.each([
    {
      name: "a missing theme mapping",
      css: makeCss({ theme: "" }),
      code: "colour-token-extra",
    },
    {
      name: "an invalid theme mapping",
      css: makeCss({ theme: "--color-primary: var(--other);" }),
      code: "theme-mapping-invalid",
    },
    {
      name: "a duplicate theme mapping",
      css: makeCss({
        theme:
          "--color-primary: var(--primary); --color-primary: var(--primary);",
      }),
      code: "theme-mapping-duplicate",
    },
    {
      name: "a duplicated theme source",
      css: makeCss({
        theme:
          "--color-primary: var(--primary); --color-secondary: var(--primary);",
      }),
      code: "theme-source-duplicate",
    },
    {
      name: "a duplicate light token",
      css: makeCss({
        light: "--primary: oklch(0.2 0.1 200); --primary: oklch(0.3 0.1 200);",
      }),
      code: "colour-token-duplicate",
    },
    {
      name: "a missing light token",
      css: makeCss({ light: "" }),
      code: "colour-token-missing",
    },
    {
      name: "a missing dark token",
      css: makeCss({ dark: "" }),
      code: "colour-token-missing",
    },
    {
      name: "an unmapped mode reference",
      css: makeCss({ light: "--primary: var(--rogue);" }),
      code: "colour-token-reference-unmapped",
    },
    {
      name: "an empty mode value",
      css: makeCss({ light: "--primary:;" }),
      code: "colour-token-value-empty",
    },
    {
      name: "a non-colour mode value",
      css: makeCss({ light: "--primary: 5px;" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "the SVG-only none keyword as a colour token",
      css: makeCss({ light: "--primary: none;" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "a compound structural value as a colour token",
      css: makeCss({ light: "--primary: 1px solid transparent;" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "a self-referencing colour token",
      css: makeCss({ light: "--primary: var(--primary);" }),
      code: "colour-token-cycle",
    },
    {
      name: "trailing garbage after a colour function",
      css: makeCss({ light: "--primary: oklch(0.5 0.2 30) garbage);" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "trailing content after an RGB function",
      css: makeCss({ light: "--primary: rgb(0 0 0)junk);" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "trailing content after a variable function",
      css: makeCss({ light: "--primary: var(--primary)junk);" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "an empty RGB function",
      css: makeCss({ light: "--primary: rgb();" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "a malformed RGB function",
      css: makeCss({ light: "--primary: rgb(garbage);" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "an invalid OKLCH channel",
      css: makeCss({ light: "--primary: oklch(5px);" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "an empty colour mix",
      css: makeCss({ light: "--primary: color-mix();" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "a non-colour variable fallback",
      css: makeCss({ light: "--primary: var(--primary, 5px);" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "a non-colour mix member",
      css: makeCss({
        light: "--primary: color-mix(in srgb, var(--primary), 5px);",
      }),
      code: "colour-token-value-invalid",
    },
    {
      name: "a mapped colour used as RGB channels",
      css: makeCss({ light: "--primary: rgb(var(--primary));" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "a mapped colour used as alpha",
      css: makeCss({ light: "--primary: rgb(0 0 0 / var(--primary));" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "an invalid nested fallback",
      css: makeCss({ light: "--primary: var(--primary, rgb());" }),
      code: "colour-token-value-invalid",
    },
    {
      name: "a colour followed by quoted junk",
      css: makeCss({ light: '--primary: red "junk";' }),
      code: "colour-token-value-invalid",
    },
  ])("rejects $name", ({ code, css }) => {
    expect(issueCodes(auditFixture({ css }))).toContain(code);
  });

  function accentCss({
    dark = "--primary: #b28cdc;",
    light = "--primary: #7a50a8;",
    name = "production",
  }: { dark?: string; light?: string; name?: string } = {}) {
    return [
      ':root[data-environment-accent="' + name + '"] {',
      "  " + light,
      "}",
      ':root.dark[data-environment-accent="' + name + '"] {',
      "  " + dark,
      "}",
    ].join("\n");
  }

  it("accepts environment accents that override mapped tokens in both modes", () => {
    expect(
      auditFixture({
        css: makeCss({
          extra: [
            accentCss(),
            accentCss({
              dark: "--primary: oklch(0.7 0.1 250);",
              light: "--primary: var(--primary-base);",
              name: "local",
            }),
          ].join("\n"),
          dark: "--primary: oklch(0.8 0.1 200); --primary-base: #7ea8df;",
          light: "--primary: oklch(0.2 0.1 200); --primary-base: #3c66a3;",
          theme:
            "--color-primary: var(--primary); --color-primary-base: var(--primary-base);",
        }),
        registry: [
          ...validRegistry,
          {
            className: "bg-primary-base",
            labelKey: "colors.accent",
            tokens: ["--primary-base"],
          },
        ],
      }),
    ).toEqual([]);
  });

  it.each([
    {
      name: "an accent without a dark block",
      extra:
        ':root[data-environment-accent="production"] { --primary: #7a50a8; }',
      codes: [
        "environment-accent-block-count",
        "environment-accent-mode-drift",
      ],
    },
    {
      name: "a repeated accent block",
      extra: accentCss() + "\n" + accentCss(),
      codes: ["environment-accent-block-count"],
    },
    {
      name: "an accent that overrides different tokens in each mode",
      extra: accentCss({ dark: "" }),
      codes: ["environment-accent-mode-drift"],
    },
    {
      name: "an accent that declares an unmapped property",
      extra: accentCss({
        dark: "--primary: #b28cdc; --radius: 1rem;",
        light: "--primary: #7a50a8; --radius: 1rem;",
      }),
      codes: ["environment-accent-declaration-invalid"],
    },
    {
      name: "an accent that sets a plain colour property",
      extra: accentCss({
        dark: "--primary: #b28cdc; color: #ffffff;",
        light: "--primary: #7a50a8;",
      }),
      codes: ["environment-accent-declaration-invalid", "raw-css-colour"],
    },
    {
      name: "an accent selector that does not outrank the dark mode",
      extra: '[data-environment-accent="production"] { --primary: #7a50a8; }',
      codes: ["environment-accent-selector-invalid", "raw-css-colour"],
    },
    {
      name: "a nested accent block",
      extra:
        '@layer base { :root[data-environment-accent="production"] { --primary: #7a50a8; } }',
      codes: ["environment-accent-selector-invalid", "raw-css-colour"],
    },
    {
      name: "an accent value that is not a colour",
      extra: accentCss({ light: "--primary: 5px;" }),
      codes: ["colour-token-value-invalid"],
    },
    {
      name: "an accent that references an unmapped token",
      extra: accentCss({ light: "--primary: var(--rogue);" }),
      codes: ["colour-token-reference-unmapped"],
    },
    {
      name: "an accent that defines a token twice",
      extra: accentCss({ light: "--primary: #7a50a8; --primary: #683f95;" }),
      codes: ["colour-token-duplicate"],
    },
    {
      name: "an accent that forms a cycle with the base mode",
      extra: accentCss({ light: "--primary: var(--secondary);" }),
      codes: ["colour-token-cycle"],
      light: "--primary: #96693f; --secondary: var(--primary);",
    },
  ])("rejects $name", ({ codes, extra, light }) => {
    const issues = auditFixture({
      css: makeCss({
        dark: "--primary: oklch(0.8 0.1 200); --secondary: #383026;",
        extra,
        light: light ?? "--primary: oklch(0.2 0.1 200); --secondary: #f3f1ec;",
        theme:
          "--color-primary: var(--primary); --color-secondary: var(--secondary);",
      }),
      registry: [
        ...validRegistry,
        {
          className: "bg-secondary",
          labelKey: "colors.secondary",
          tokens: ["--secondary"],
        },
      ],
    });

    expect(issueCodes(issues)).toEqual(expect.arrayContaining(codes));
  });

  it("rejects multi-token mode dependency cycles", () => {
    const issues = auditFixture({
      css: makeCss({
        dark: "--primary: var(--secondary); --secondary: var(--primary);",
        light: "--primary: var(--secondary); --secondary: var(--primary);",
        theme:
          "--color-primary: var(--primary); --color-secondary: var(--secondary);",
      }),
      registry: [
        ...validRegistry,
        {
          className: "bg-secondary",
          labelKey: "colors.secondary",
          tokens: ["--secondary"],
        },
      ],
    });

    expect(issueCodes(issues)).toContain("colour-token-cycle");
  });

  it("rejects registry drift and duplicate labels", () => {
    const issues = auditFixture({
      registry: [
        ...validRegistry,
        {
          className: "bg-rogue",
          labelKey: "colors.primary",
          tokens: ["--rogue"],
        },
      ],
    });
    const codes = issueCodes(issues);

    expect(codes).toContain("colour-registry-duplicate-label");
    expect(codes).toContain("colour-token-extra");
  });

  it("requires registry classes to use every declared token", () => {
    const issues = auditFixture({
      registry: [{ ...validRegistry[0]!, className: "p-4" }],
    });

    expect(issueCodes(issues)).toContain("colour-registry-class-token-missing");
  });

  it.each([
    "border-s-primary",
    "border-bs-primary",
    "text-shadow-primary",
    "inset-shadow-primary",
    "inset-ring-primary",
    "mask-linear-from-primary",
    "mask-x-from-primary",
    "mask-y-to-primary",
    "scrollbar-thumb-primary",
    "bg-primary/[0.35]",
    "bg-primary/33.3",
    "bg-primary/(--opacity)",
  ])("maps Tailwind v4 semantic colour utility %s", (className) => {
    expect(
      auditFixture({
        registry: [{ ...validRegistry[0]!, className }],
      }),
    ).toEqual([]);
  });

  it("requires literal registry class sources for Tailwind discovery", () => {
    const source = [
      'const prefix = "bg";',
      "export const colourBook = {",
      "  actions: [{",
      '    className: [prefix, "primary"].join("-"),',
      '    labelKey: "colors.primary",',
      '    tokens: ["--primary"],',
      "  }],",
      "};",
    ].join("\n");
    const issues = auditFixture({
      files: [{ path: "src/design-system/colour-registry.ts", source }],
    });
    const codes = issueCodes(issues);

    expect(codes).toContain("colour-registry-class-literal");
    expect(codes).toContain("colour-registry-class-source-drift");
  });

  it("rejects concatenated registry classes that Tailwind cannot discover", () => {
    const source = [
      "export const colourBook = {",
      "  actions: [{",
      '    className: "bg" + "-primary text-primary/80",',
      '    labelKey: "colors.primary",',
      '    tokens: ["--primary"],',
      "  }],",
      "};",
    ].join("\n");
    const codes = issueCodes(
      auditFixture({
        files: [{ path: "src/design-system/colour-registry.ts", source }],
      }),
    );

    expect(codes).toContain("colour-registry-class-literal");
    expect(codes).toContain("colour-registry-class-source-drift");
  });

  it.each([
    {
      name: "a raw colour under another selector",
      css: makeCss({ extra: ".rogue { color: #fff; }" }),
      code: "raw-css-colour",
    },
    {
      name: "a named colour under another selector",
      css: makeCss({ extra: ".rogue { background: rebeccapurple; }" }),
      code: "raw-css-colour",
    },
    {
      name: "a system colour under another selector",
      css: makeCss({ extra: ".rogue { color: CanvasText; }" }),
      code: "raw-css-colour",
    },
    {
      name: "an unmapped CSS variable",
      css: makeCss({ extra: ".rogue { color: var(--rogue); }" }),
      code: "unmapped-css-token",
    },
    {
      name: "a colour mapping outside the theme block",
      css: makeCss({ extra: ".rogue { --color-rogue: var(--rogue); }" }),
      code: "theme-mapping-location",
    },
    {
      name: "an unregistered alias of a mapped colour",
      css: makeCss({
        light: "--primary: oklch(0.2 0.1 200); --brand: var(--primary);",
      }),
      code: "unregistered-colour-token",
    },
    {
      name: "an unmapped scrollbar colour",
      css: makeCss({
        extra: ".rogue { scrollbar-color: var(--rogue) auto; }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped WebKit text fill colour",
      css: makeCss({
        extra: ".rogue { -webkit-text-fill-color: var(--rogue); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped text emphasis colour",
      css: makeCss({
        extra: ".rogue { text-emphasis-color: var(--rogue); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped colour in a border image gradient",
      css: makeCss({
        extra:
          ".rogue { border-image-source: linear-gradient(var(--rogue), var(--primary)); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped colour in a background gradient",
      css: makeCss({
        extra:
          ".rogue { background-image: linear-gradient(var(--rogue), var(--primary)); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unregistered colour alias in a mixed declaration",
      css: makeCss({
        extra:
          ".rogue { --rogue: var(--primary); border: 1px solid var(--rogue); }",
      }),
      code: "unregistered-colour-token",
    },
    {
      name: "an unmapped border shorthand colour",
      css: makeCss({ extra: ".rogue { border: 1px solid var(--rogue); }" }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped shadow colour",
      css: makeCss({
        extra: ".rogue { box-shadow: 0 0 2px var(--rogue); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an indirect unmapped gradient colour",
      css: makeCss({
        extra:
          ".rogue { --image: linear-gradient(var(--rogue), var(--primary)); background-image: var(--image); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped gradient hidden by conflicting custom properties",
      css: makeCss({
        extra: [
          ".safe { --hero: url('/safe.png'); }",
          ".rogue { --hero: linear-gradient(var(--rogue), var(--primary)); }",
          ".consumer { background-image: var(--hero); }",
        ].join("\n"),
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped list image gradient colour",
      css: makeCss({
        extra:
          ".rogue { list-style-image: linear-gradient(var(--rogue), var(--primary)); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped generated-content gradient colour",
      css: makeCss({
        extra:
          ".rogue::before { content: linear-gradient(var(--rogue), var(--primary)); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped logical border colour",
      css: makeCss({
        extra: ".rogue { border-inline: 1px solid var(--rogue); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped WebKit text stroke colour",
      css: makeCss({
        extra: ".rogue { -webkit-text-stroke: 1px var(--rogue); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped backdrop shadow colour",
      css: makeCss({
        extra: ".rogue { backdrop-filter: drop-shadow(0 0 2px var(--rogue)); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped WebKit backdrop shadow colour",
      css: makeCss({
        extra:
          ".rogue { -webkit-backdrop-filter: drop-shadow(0 0 2px var(--rogue)); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped mask gradient colour",
      css: makeCss({
        extra:
          ".rogue { mask: linear-gradient(var(--rogue), var(--primary)); }",
      }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped text emphasis shorthand colour",
      css: makeCss({ extra: ".rogue { text-emphasis: var(--rogue); }" }),
      code: "unmapped-css-token",
    },
    {
      name: "an unmapped caret shorthand colour",
      css: makeCss({ extra: ".rogue { caret: var(--rogue); }" }),
      code: "unmapped-css-token",
    },
    {
      name: "an invalid automatic colour compound",
      css: makeCss({
        extra: ".rogue { outline-color: var(--primary) auto; }",
      }),
      code: "unsemantic-css-colour",
    },
    {
      name: "a reversed caret automatic colour compound",
      css: makeCss({
        extra: ".rogue { caret-color: auto var(--primary); }",
      }),
      code: "unsemantic-css-colour",
    },
    {
      name: "an escaped raw shorthand colour",
      css: makeCss({ extra: ".rogue { border: 1px solid r\\65 d; }" }),
      code: "unsemantic-css-colour",
    },
  ])("rejects $name", ({ code, css }) => {
    expect(issueCodes(auditFixture({ css }))).toContain(code);
  });

  it("rejects raw colour definitions in another stylesheet", () => {
    const issues = auditFixture({
      files: [
        {
          path: "src/components/rogue.css",
          source: ".rogue { --brand: hsl(0 100% 50%); }",
        },
      ],
    });

    expect(issueCodes(issues)).toContain("raw-css-colour");
  });

  it.each([
    ["a hex literal", 'const colour = "#c0ffee";', "raw-colour-literal"],
    [
      "an RGB function",
      'const colour = "rgb(0 0 0 / 50%)";',
      "raw-colour-literal",
    ],
    [
      "an HSL function",
      'const colour = "hsl(0 100% 50%)";',
      "raw-colour-literal",
    ],
    [
      "an OKLCH function",
      'const colour = "oklch(0.5 0.2 30)";',
      "raw-colour-literal",
    ],
    [
      "a colour-mix function",
      'const colour = "color-mix(in oklch, red, blue)";',
      "raw-colour-literal",
    ],
    [
      "a palette utility",
      'const classes = "dark:hover:bg-blue-500/50";',
      "tailwind-palette-colour",
    ],
    [
      "a logical border palette utility",
      'const classes = "border-s-red-500 border-be-red-500";',
      "tailwind-palette-colour",
    ],
    [
      "a text shadow palette utility",
      'const classes = "text-shadow-red-500";',
      "tailwind-palette-colour",
    ],
    [
      "an inset ring palette utility",
      'const classes = "inset-ring-red-500";',
      "tailwind-palette-colour",
    ],
    [
      "a mask stop palette utility",
      'const classes = "mask-linear-from-red-500";',
      "tailwind-palette-colour",
    ],
    [
      "a horizontal mask stop palette utility",
      'const classes = "mask-x-from-red-500";',
      "tailwind-palette-colour",
    ],
    [
      "a vertical mask stop palette utility",
      'const classes = "mask-y-via-blue-500";',
      "tailwind-palette-colour",
    ],
    [
      "a scrollbar palette utility",
      'const classes = "scrollbar-thumb-red-500";',
      "tailwind-palette-colour",
    ],
    [
      "a white utility",
      'const classes = "text-white";',
      "tailwind-palette-colour",
    ],
    [
      "a black utility",
      'const classes = "bg-black";',
      "tailwind-palette-colour",
    ],
    [
      "a palette utility with decimal opacity",
      'const classes = "bg-red-500/33.3";',
      "tailwind-palette-colour",
    ],
    [
      "a palette utility with custom opacity",
      'const classes = "bg-red-500/(--opacity)";',
      "tailwind-palette-colour",
    ],
    [
      "an arbitrary hex utility",
      'const classes = "shadow-[0_0_4px_#000]";',
      "raw-colour-literal",
    ],
    [
      "an arbitrary variable utility",
      'const classes = "bg-[var(--primary)]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an arbitrary structural colour utility",
      'const classes = "bg-[transparent]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an arbitrary theme colour utility",
      'const classes = "bg-[theme(--color-primary)]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an arbitrary colour property",
      'const classes = "[color:var(--primary)]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "a custom-property shorthand utility",
      'const classes = "bg-(--rogue)";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an explicitly typed colour shorthand utility",
      'const classes = "text-(color:--rogue)";',
      "tailwind-arbitrary-colour",
    ],
    [
      "a colour-bearing arbitrary background image",
      'const classes = "[background-image:linear-gradient(var(--primary),var(--primary))]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "a typed image gradient with an unmapped colour",
      'const classes = "bg-[image:linear-gradient(var(--rogue),var(--primary))]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "a typed image gradient with raw colours",
      'const classes = "bg-[image:linear-gradient(red,blue)]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an ambiguous arbitrary background variable",
      'const classes = "[background:var(--rogue)]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an escaped arbitrary colour",
      'const classes = "border-[r\\\\65 d]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an arbitrary logical border colour",
      'const classes = "[border-inline:1px_solid_red]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an arbitrary WebKit text stroke colour",
      'const classes = "[-webkit-text-stroke:1px_red]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an arbitrary backdrop shadow colour",
      'const classes = "[backdrop-filter:drop-shadow(0_0_2px_red)]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an arbitrary mask gradient colour",
      'const classes = "[mask:linear-gradient(red,blue)]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an arbitrary custom-property raw gradient",
      'const classes = "[--hero:linear-gradient(red,blue)] [background-image:var(--hero)]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an arbitrary custom-property unmapped gradient",
      'const classes = "[--hero:linear-gradient(var(--rogue),var(--primary))] [background-image:var(--hero)]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an arbitrary list image gradient",
      'const classes = "[list-style-image:linear-gradient(red,blue)]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an arbitrary generated-content gradient",
      'const classes = "[content:linear-gradient(red,blue)]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "an unmapped arbitrary border image gradient",
      'const classes = "[border-image-source:linear-gradient(var(--rogue),var(--primary))]";',
      "tailwind-arbitrary-colour",
    ],
    [
      "a dynamic template utility",
      "const classes = \x60bg-" + "$" + "{tone}\x60;",
      "dynamic-colour-utility",
    ],
    [
      "a dynamic utility after a template expression",
      "const classes = \x60" + "$" + "{variant}:bg-" + "$" + "{tone}\x60;",
      "dynamic-colour-utility",
    ],
    [
      "a dynamic arbitrary utility",
      "const classes = \x60bg-[" + "$" + "{tone}]\x60;",
      "dynamic-colour-utility",
    ],
    [
      "a dynamic arbitrary colour property",
      "const classes = \x60[color:" + "$" + "{tone}]\x60;",
      "dynamic-colour-utility",
    ],
    [
      "a concatenated utility",
      'const classes = "text-" + tone;',
      "dynamic-colour-utility",
    ],
    [
      "a concatenated utility after a prefix",
      'const classes = prefix + "bg-" + tone;',
      "dynamic-colour-utility",
    ],
    [
      "a utility assembled from static separators",
      'const classes = "bg" + "-" + tone;',
      "dynamic-colour-utility",
    ],
    [
      "a utility assembled with concat",
      'const classes = "bg".concat("-", tone);',
      "dynamic-colour-utility",
    ],
    [
      "a utility assembled with join",
      'const classes = ["bg", tone].join("-");',
      "dynamic-colour-utility",
    ],
    [
      "a standalone named colour",
      'const status = "red";',
      "raw-colour-literal",
    ],
  ])("rejects %s", (_, source, code) => {
    expect(
      issueCodes(
        auditFixture({
          files: [{ path: "src/fixture.tsx", source }],
        }),
      ),
    ).toContain(code);
  });

  it.each([
    [
      "an inline semantic variable",
      'export const Fixture = () => <div style={{ color: "var(--primary)" }} />;',
      "inline-colour-style",
    ],
    [
      "a dynamic inline colour",
      "export const Fixture = () => <div style={{ color: value }} />;",
      "inline-colour-style",
    ],
    [
      "an inline style spread",
      "export const Fixture = () => <div style={{ ...styles }} />;",
      "dynamic-inline-style",
    ],
    [
      "a computed inline style property",
      "export const Fixture = () => <div style={{ [property]: value }} />;",
      "dynamic-inline-style",
    ],
    [
      "an inline style getter",
      "export const Fixture = () => <div style={{ get color() { return value; } }} />;",
      "dynamic-inline-style",
    ],
    [
      "an inline mapped-token override",
      'export const Fixture = () => <div style={{ "--primary": value } as React.CSSProperties} />;',
      "inline-colour-style",
    ],
    [
      "an inline unregistered colour alias",
      'export const Fixture = () => <div style={{ "--alias": "var(--primary)" } as React.CSSProperties} />;',
      "inline-colour-style",
    ],
    [
      "a raw chart colour",
      'const chart = { color: "red" };',
      "unsemantic-colour-value",
    ],
    [
      "a raw caret colour before auto",
      'const chart = { caretColor: "red auto" };',
      "unsemantic-colour-value",
    ],
    [
      "a raw system caret colour before auto",
      'const chart = { caretColor: "CanvasText auto" };',
      "unsemantic-colour-value",
    ],
    [
      "a raw scrollbar colour before a structural colour",
      'const chart = { scrollbarColor: "red currentColor" };',
      "unsemantic-colour-value",
    ],
    [
      "a raw scrollbar colour after a structural colour",
      'const chart = { scrollbarColor: "transparent blue" };',
      "unsemantic-colour-value",
    ],
    [
      "an unregistered colour alias in configuration",
      'const theme = { "--alias": "var(--primary)" };',
      "unsemantic-colour-value",
    ],
    [
      "a raw border shorthand",
      'const chart = { border: "1px solid red" };',
      "unsemantic-colour-value",
    ],
    [
      "a raw background shorthand",
      'const chart = { background: "red" };',
      "unsemantic-colour-value",
    ],
    [
      "an unmapped object gradient colour",
      'const chart = { backgroundImage: "linear-gradient(var(--rogue),var(--primary))" };',
      "unsemantic-colour-value",
    ],
    [
      "an unmapped object list image gradient colour",
      'const chart = { listStyleImage: "linear-gradient(var(--rogue),var(--primary))" };',
      "unsemantic-colour-value",
    ],
    [
      "an unmapped object shadow colour",
      'const chart = { boxShadow: "0 0 4px var(--rogue)" };',
      "unsemantic-colour-value",
    ],
    [
      "an unmapped object logical border colour",
      'const chart = { borderInline: "1px solid var(--rogue)" };',
      "unsemantic-colour-value",
    ],
    [
      "a dynamic background shorthand",
      "const chart = { background: userColour };",
      "dynamic-colour-value",
    ],
    [
      "a dynamic border shorthand",
      "const chart = { border };",
      "dynamic-colour-value",
    ],
    [
      "an imperative colour style",
      'node.style.color = "red";',
      "imperative-colour-style",
    ],
    [
      "an imperative colour style through computed access",
      'node["style"].color = value;',
      "imperative-colour-style",
    ],
    [
      "an imperative colour style through a dynamic owner",
      "node[styleKey].color = value;",
      "imperative-colour-style",
    ],
    [
      "a compound imperative colour assignment",
      "node.style.color ||= value;",
      "imperative-colour-style",
    ],
    [
      "a nullish computed imperative colour assignment",
      'node["style"]["color"] ??= value;',
      "imperative-colour-style",
    ],
    [
      "an appended imperative cssText assignment",
      "node.style.cssText += rule;",
      "imperative-colour-style",
    ],
    [
      "an imperative style text assignment",
      "style.textContent = rule;",
      "imperative-colour-style",
    ],
    [
      "an imperative style HTML assignment",
      "style.innerHTML = rule;",
      "imperative-colour-style",
    ],
    [
      "an injected HTML assignment",
      "container.innerHTML = '<div style=\"color:var(--rogue)\"></div>';",
      "imperative-colour-style",
    ],
    [
      "an adjacent HTML insertion",
      'container.insertAdjacentHTML("beforeend", rawMarkup);',
      "imperative-colour-style",
    ],
    [
      "a parsed SVG document",
      'new DOMParser().parseFromString(rawSvg, "image/svg+xml");',
      "imperative-colour-style",
    ],
    [
      "an imperative canvas fill colour",
      "ctx.fillStyle = userColour;",
      "imperative-colour-style",
    ],
    [
      "an imperative canvas stroke colour",
      "ctx.strokeStyle = userColour;",
      "imperative-colour-style",
    ],
    [
      "an imperative canvas shadow colour",
      "ctx.shadowColor = userColour;",
      "imperative-colour-style",
    ],
    [
      "an imperative canvas gradient stop",
      "gradient.addColorStop(0, userColour);",
      "imperative-colour-style",
    ],
    [
      "an imperative SVG paint",
      'node.setAttribute("fill", userColour);',
      "imperative-colour-style",
    ],
    [
      "an imperative unmapped SVG paint",
      'node.setAttribute("stroke", "var(--rogue)");',
      "imperative-colour-style",
    ],
    [
      "an imperative SVG paint through computed method access",
      'node["setAttribute"]("fill", value);',
      "imperative-colour-style",
    ],
    [
      "a namespaced imperative SVG paint",
      'node.setAttributeNS(null, "fill", value);',
      "imperative-colour-style",
    ],
    [
      "an inserted stylesheet rule",
      'sheet.insertRule(".x { color: var(--rogue); }");',
      "imperative-colour-style",
    ],
    [
      "a synchronously replaced stylesheet",
      "sheet.replaceSync(rule);",
      "imperative-colour-style",
    ],
    [
      "an asynchronously replaced stylesheet",
      "sheet.replace(rule);",
      "imperative-colour-style",
    ],
    [
      "an added stylesheet rule",
      "sheet.addRule(selector, rule);",
      "imperative-colour-style",
    ],
    [
      "a replaced stylesheet whose receiver is unknown",
      "document.adoptedStyleSheets[0].replace(rule);",
      "imperative-colour-style",
    ],
    [
      "a replaced stylesheet given a string and a padding argument",
      'sheet.replace(".x { color: var(--rogue); }", 0);',
      "imperative-colour-style",
    ],
    [
      "a replaced stylesheet given a spread after a regex",
      "sheet.replace(/x/u, ...rules);",
      "imperative-colour-style",
    ],
    [
      "a stylesheet replace that shadows a router binding",
      [
        'import { useRouter } from "next/navigation";',
        "const router = useRouter();",
        "function apply(router: CSSStyleSheet) { router.replace(rule); }",
      ].join("\n"),
      "imperative-colour-style",
    ],
    [
      "a stylesheet replace through a let binding named like a router",
      [
        'import { useRouter } from "next/navigation";',
        "let router = useRouter();",
        "router.replace(rule);",
      ].join("\n"),
      "imperative-colour-style",
    ],
    [
      "a stylesheet replace through a router hook not from Next",
      [
        'import { useRouter } from "./sheets";',
        "const router = useRouter();",
        "router.replace(rule);",
      ].join("\n"),
      "imperative-colour-style",
    ],
    [
      "a createElement style prop",
      'React.createElement("div", { style: styles });',
      "dynamic-inline-style",
    ],
    [
      "a createElement SVG prop spread",
      'React.createElement("svg", { ...props });',
      "dynamic-svg-colour",
    ],
    [
      "an unmapped CSS-in-JS colour",
      "const styles = css\x60color: var(--rogue);\x60;",
      "unmapped-css-token",
    ],
    [
      "an unmapped CSS-in-JS border colour",
      "const styles = css\x60border: 1px solid var(--rogue);\x60;",
      "unmapped-css-token",
    ],
    [
      "an unmapped CSS-in-JS list image gradient",
      "const styles = css\x60list-style-image: linear-gradient(var(--rogue), var(--primary));\x60;",
      "unmapped-css-token",
    ],
    [
      "a raw CSS-in-JS shorthand colour",
      "const styles = css\x60border: 1px solid rebeccapurple;\x60;",
      "raw-colour-literal",
    ],
    [
      "a dynamic CSS-in-JS shorthand colour",
      "const styles = css\x60border: 1px solid " + "$" + "{colour};\x60;",
      "dynamic-colour-value",
    ],
    [
      "a dynamic CSS-in-JS background colour",
      "const styles = css\x60background: " + "$" + "{colour};\x60;",
      "dynamic-colour-value",
    ],
    [
      "a dynamic CSS-in-JS shadow colour",
      "const styles = css\x60box-shadow: 0 0 3px " + "$" + "{colour};\x60;",
      "dynamic-colour-value",
    ],
    [
      "an embedded style element",
      "export const Fixture = () => <style>{'.x{color:var(--rogue)}'}</style>;",
      "dynamic-colour-style",
    ],
    [
      "an injected HTML style",
      "export const Fixture = () => <div dangerouslySetInnerHTML={{ __html: '<style>.x{color:var(--rogue)}</style>' }} />;",
      "dynamic-colour-style",
    ],
    [
      "a raw SVG fill",
      'export const Fixture = () => <svg fill="#fff" />;',
      "raw-svg-colour",
    ],
    [
      "a kebab-case SVG stop colour",
      'export const Fixture = () => <stop stop-color="var(--rogue)" />;',
      "raw-svg-colour",
    ],
    [
      "a dynamic SVG stroke",
      "export const Fixture = () => <svg stroke={colour} />;",
      "dynamic-svg-colour",
    ],
    [
      "an SVG attribute spread",
      "export const Fixture = () => <svg {...props} />;",
      "dynamic-svg-colour",
    ],
    [
      "an SVG filter primitive spread",
      "export const Fixture = () => <feFlood {...props} />;",
      "dynamic-svg-colour",
    ],
    [
      "an inherited-fill SVG container spread",
      "export const Fixture = () => <marker {...props} />;",
      "dynamic-svg-colour",
    ],
    [
      "an animated SVG colour list",
      'export const Fixture = () => <animate attributeName="fill" values="red;blue" />;',
      "raw-svg-colour",
    ],
    [
      "an animated SVG set value",
      'export const Fixture = () => <set attributeName="fill" to="#fff" />;',
      "raw-svg-colour",
    ],
  ])("rejects %s", (_, source, code) => {
    expect(
      issueCodes(
        auditFixture({
          files: [{ path: "src/fixture.tsx", source }],
        }),
      ),
    ).toContain(code);
  });

  it("parses and audits JSX source files", () => {
    const issues = auditFixture({
      files: [
        {
          path: "src/fixture.jsx",
          source:
            'export const Fixture = () => <svg fill="red" style={{ color: "red" }} />;',
        },
      ],
    });
    const codes = issueCodes(issues);

    expect(codes).toContain("raw-svg-colour");
    expect(codes).toContain("inline-colour-style");
  });

  it("does not mistake Next router or string replacement for a stylesheet", () => {
    expect(
      auditFixture({
        files: [
          {
            path: "src/fixture.tsx",
            source: [
              'import { useRouter as useAppRouter } from "next/navigation";',
              "export function useFixture(text: string) {",
              "  const router = useAppRouter();",
              '  router.replace("/triage", { scroll: false });',
              '  router.replace("/triage");',
              '  return (text ?? "").replace(/\\s+/gu, " ");',
              "}",
            ].join("\n"),
          },
        ],
      }),
    ).toEqual([]);
  });

  it("allows local JSX SVG paint servers with semantic fallbacks", () => {
    expect(
      auditFixture({
        files: [
          {
            path: "src/fixture.tsx",
            source:
              'export const Fixture = () => <svg fill="url(\'#fff\') var(--primary)"><path id="face" /><use href="#face" /></svg>;',
          },
        ],
      }),
    ).toEqual([]);
  });

  it("allows exactly the provider-independent fatal colour fallback", () => {
    const source = [
      "export const Fatal = () => (",
      "  <html>",
      '    <body style={{ backgroundColor: "Canvas", color: "CanvasText" }}>',
      "      <button",
      "        style={{",
      '          border: "1px solid ButtonBorder",',
      '          backgroundColor: "ButtonFace",',
      '          color: "ButtonText",',
      "        }}",
      "      />",
      "    </body>",
      "  </html>",
      ");",
    ].join("\n");

    expect(
      auditFixture({
        files: [{ path: "src/app/global-error.tsx", source }],
        requireFatalErrorFallback: true,
      }),
    ).toEqual([]);
  });

  it("rejects changed or missing fatal fallback colours", () => {
    const source = [
      "export const Fatal = () => (",
      "  <html>",
      '    <body style={{ backgroundColor: "Canvas", color: "CanvasText" }}>',
      "      <button",
      "        style={{",
      '          border: "1px solid ButtonBorder",',
      '          backgroundColor: "Canvas",',
      '          color: "ButtonText",',
      "        }}",
      "      />",
      "    </body>",
      "  </html>",
      ");",
    ].join("\n");
    const codes = issueCodes(
      auditFixture({
        files: [{ path: "src/app/global-error.tsx", source }],
        requireFatalErrorFallback: true,
      }),
    );

    expect(codes).toContain("inline-colour-style");
    expect(codes).toContain("fatal-colour-fallback-count");
  });

  it("audits standalone SVG assets", () => {
    const issues = auditFixture({
      files: [
        {
          path: "public/rogue.svg",
          source:
            '<svg fill="red"><path class="fill-red-500" stroke="#fff" /></svg>',
        },
      ],
    });

    expect(issueCodes(issues)).toContain("raw-svg-colour");
    expect(issueCodes(issues)).toContain("tailwind-palette-colour");
  });

  it("rejects standalone SVG colour styles and presentation attributes", () => {
    const issues = auditFixture({
      files: [
        {
          path: "public/rogue.svg",
          source: [
            '<svg style="fill:var(--rogue)">',
            "  <style>.stop { stop-color: var(--rogue); }</style>",
            '  <stop stop-color="var(--rogue)" />',
            "</svg>",
          ].join("\n"),
        },
      ],
    });
    const codes = issueCodes(issues);

    expect(codes).toContain("svg-inline-style");
    expect(codes).toContain("svg-style-block");
    expect(codes).toContain("raw-svg-colour");
  });

  it.each([
    ["public/brand/provena-logo.svg", "#FFFFFF"],
    ["public/brand/provena-logo-black.svg", "#000000"],
  ])("allows only the supplied brand fill in %s", (brandPath, fill) => {
    const brandSource = `<svg><path fill="${fill}" /></svg>`;

    expect(
      auditFixture({ files: [{ path: brandPath, source: brandSource }] }),
    ).toEqual([]);

    for (const file of [
      { path: "public/other.svg", source: brandSource },
      { path: brandPath, source: '<svg><path fill="#fff" /></svg>' },
      { path: brandPath, source: `<svg><path stroke="${fill}" /></svg>` },
      { path: brandPath, source: `<svg><rect fill="${fill}" /></svg>` },
    ]) {
      expect(issueCodes(auditFixture({ files: [file] }))).toContain(
        "raw-svg-colour",
      );
    }
  });

  it("allows local SVG paint servers and ignores commented markup", () => {
    const issues = auditFixture({
      files: [
        {
          path: "public/gradient.svg",
          source: [
            "<!DOCTYPE svg [<!ENTITY unused \"<path fill='red'/>\">]>",
            '<!-- <path fill="red" style="fill:red" /> -->',
            '<svg fill="url( #gradient )">',
            '  <linearGradient id="gradient">',
            "    <stop stop-color=\"url('#gradient') var(--primary)\" />",
            "  </linearGradient>",
            '  <path fill="context-fill" data-copy=\'fill="red"\' />',
            '  <animate data-copy=\'attributeName="fill" values="red;blue"\' />',
            '  <use href="#face" />',
            '  <linearGradient id="é" />',
            '  <path fill="url(#é)" />',
            '  <title>Example fill="red" label</title>',
            '  <text>stroke="#fff" is documentation, not an attribute</text>',
            '  <![CDATA[<path fill="red" style="fill:red" />]]>',
            "</svg>",
          ].join("\n"),
        },
      ],
    });

    expect(issues).toEqual([]);
  });

  it("rejects invalid local SVG paint-server syntax", () => {
    const issues = auditFixture({
      files: [
        {
          path: "public/invalid-paint.svg",
          source: [
            "<svg fill='url(\" #gradient \")'>",
            '  <path stroke="url(#gradient) inherit" />',
            "</svg>",
          ].join("\n"),
        },
      ],
    });

    expect(issueCodes(issues)).toContain("raw-svg-colour");
  });

  it("rejects animated colours in standalone SVG assets", () => {
    const issues = auditFixture({
      files: [
        {
          path: "public/animated.svg",
          source:
            '<svg><animate attributeName="fill" values="red;blue" /></svg>',
        },
      ],
    });

    expect(issueCodes(issues)).toContain("raw-svg-colour");
  });

  it("keeps the repository in exact semantic-colour compliance", async () => {
    const registry = Object.values(colourBook).flatMap((section) =>
      section.map(({ className, labelKey, tokens }) => ({
        className,
        labelKey,
        tokens,
      })),
    );

    expect(
      auditColourPolicy({
        files: await readRepositorySources(),
        registry,
        requireFatalErrorFallback: true,
      }),
    ).toEqual([]);
  }, 20_000);
});
