// @vitest-environment node

import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const webRoot = fileURLToPath(new URL("../../../", import.meta.url));
const configPath = fileURLToPath(
  new URL("../../../eslint.config.mjs", import.meta.url),
);
const eslint = new ESLint({
  cwd: webRoot,
  overrideConfigFile: configPath,
});
const localizationRuleIds = new Set([
  "no-restricted-syntax",
  "react/jsx-no-literals",
]);

// ESLint resolves the flat config and loads every plugin lazily on its first
// lintText call, which on a loaded CI runner exceeds vitest's five-second
// default. Left implicit, that one-time cost is charged to whichever case runs
// first and fails it; priming here attributes setup to setup and leaves the
// assertions and their timeout untouched.
beforeAll(async () => {
  await eslint.lintText("export const Warmup = 1;\n", {
    filePath: "src/warmup.ts",
  });
}, 60_000);

async function lintLocalization(source: string, filePath = "src/fixture.tsx") {
  const [result] = await eslint.lintText(source, { filePath });

  if (result === undefined) {
    throw new Error("ESLint did not return a lint result.");
  }

  const fatalMessages = result.messages.filter(({ fatal }) => fatal);

  expect(fatalMessages).toEqual([]);

  return result.messages.filter(
    ({ ruleId }) => ruleId !== null && localizationRuleIds.has(ruleId),
  );
}

describe("catalog-backed UI copy policy", () => {
  it.each([
    ["direct JSX text", "export const Fixture = () => <p>Raw copy</p>;"],
    [
      "a direct JSX expression",
      'export const Fixture = () => <p>{"Raw copy"}</p>;',
    ],
    [
      "a conditional JSX branch",
      'export const Fixture = ({ ready }: { ready: boolean }) => <p>{ready ? "Ready copy" : "Waiting copy"}</p>;',
    ],
    [
      "a logical JSX branch",
      'export const Fixture = ({ ready }: { ready: boolean }) => <p>{ready && "Ready copy"}</p>;',
    ],
    [
      "an array JSX item",
      'export const Fixture = ({ value }: { value: string }) => <p>{["Raw copy", value]}</p>;',
    ],
    [
      "templated JSX text",
      "export const Fixture = ({ name }: { name: string }) => <>{`Raw ${name}`}</>;",
    ],
    [
      "concatenated JSX text",
      'export const Fixture = ({ name }: { name: string }) => <p>{"Raw " + name}</p>;',
    ],
    [
      "partially translated concatenated JSX text",
      'export const Fixture = ({ name, t }: { name: string; t: (key: string) => string }) => <p>{t("greeting") + name}</p>;',
    ],
    [
      "copy returned by a render callback",
      'export const Fixture = ({ items }: { items: string[] }) => <p>{items.map(() => "Raw copy")}</p>;',
    ],
    [
      "copy returned by a block render callback",
      'export const Fixture = ({ items }: { items: string[] }) => <p>{items.map(function render() { return "Raw copy"; })}</p>;',
    ],
    [
      "a direct text prop",
      'export const Fixture = () => <button aria-label="Raw label" />;',
    ],
    [
      "an expression text prop",
      'export const Fixture = () => <section title={"Raw title"} />;',
    ],
    [
      "a conditional text prop",
      'export const Fixture = ({ ready }: { ready: boolean }) => <input placeholder={ready ? "Ready copy" : "Waiting copy"} />;',
    ],
    [
      "a templated text prop",
      "export const Fixture = ({ name }: { name: string }) => <section aria-label={`Raw ${name}`} />;",
    ],
    [
      "a concatenated text prop",
      'export const Fixture = ({ name }: { name: string }) => <section description={"Raw " + name} />;',
    ],
    [
      "a partially translated concatenated text prop",
      'export const Fixture = ({ name, t }: { name: string; t: (key: string) => string }) => <section description={t("greeting") + name} />;',
    ],
    [
      "a custom label prop",
      'export const Fixture = () => <Dialog confirmLabel="Raw confirmation" />;',
    ],
    [
      "a children prop",
      'export const Fixture = () => <Dialog children="Raw child copy" />;',
    ],
    [
      "copy returned by a children-prop callback",
      'export const Fixture = ({ items }: { items: string[] }) => <Dialog children={items.map(() => "Raw child copy")} />;',
    ],
  ])("rejects %s", async (_, source) => {
    expect(await lintLocalization(source)).not.toHaveLength(0);
  });

  it("allows catalog lookups, dynamic data, and machine-facing props", async () => {
    const source = `
      type Props = {
        items: string[];
        name: string;
        ready: boolean;
        state: string;
      };
      export const Fixture = ({ items, name, ready, state }: Props) => {
        const t = (key: string, values?: Record<string, string>) =>
          values ? key : key;
        return (
          <section
            aria-label={t("sectionLabel")}
            className="grid gap-4"
            data-slot="fixture"
            href="/roles"
            id="fixture"
            role="status"
            title={ready ? t("readyTitle") : t("waitingTitle")}
            type="button"
            value="machine-value"
          >
            <p>{t("description")}</p>
            <p>{t("welcome", { name })}</p>
            <p>{state === "ready" ? t("ready") : t("waiting")}</p>
            <>{items.map((item) => t(item))}</>
            <Dialog children={items.map((item) => t(item))} />
            <p>{name}</p>
          </section>
        );
      };
    `;

    expect(await lintLocalization(source)).toEqual([]);
  });

  it("does not mistake a machine-value comparison for rendered copy", async () => {
    const source = `
      export const Fixture = ({ state }: { state: string }) => {
        const t = (key: string) => key;
        return <p>{state === "ready" ? t("ready") : t("waiting")}</p>;
      };
    `;

    expect(await lintLocalization(source)).toEqual([]);
  });

  it.each([
    "src/fixture.test.tsx",
    "src/test/fixture.tsx",
    "src/app/api/fixture/route.tsx",
  ])("excludes non-runtime-copy path %s", async (filePath) => {
    expect(
      await lintLocalization(
        "export const Fixture = () => <p>Fixture copy</p>;",
        filePath,
      ),
    ).toEqual([]);
  });
});
