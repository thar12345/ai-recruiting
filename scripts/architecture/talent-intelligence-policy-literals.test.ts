import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { talentIntelligencePolicySettings } from "@provena/domain";
import ts from "typescript";

/**
 * PRO-761. The talent intelligence modules read every tuning number from the policy version they pinned, and
 * `packages/domain/src/talent-intelligence/policy.ts` is the one TypeScript file that writes a default and its
 * limits. A module that writes the same number again would keep working after a Member changed the setting,
 * and quietly ignore the change; the sample minimums of a tenure baseline, which can never go below ten, are
 * the literal most likely to be hard-coded. This test reads the modules' source and fails on:
 *
 * 1. a money amount the policy owns (a default of at least 40 million millionths of a dollar), written in
 *    any digit form: 50_000_000, 50000000, 5e7, 0x2faf080, 50_000_000n, or as digits inside a string;
 * 2. a numeric literal equal to a setting's default that is assigned to a name that says what the setting
 *    is (`const tenureBaselineMinCompanyStints = 10`): every significant word of the setting's column name
 *    is in the identifier;
 * 3. a constant named `...Defaults` that holds an object of numbers, which is a second table of defaults
 *    (the numbers inside it are not reported again);
 * 4. an import of the catalogue (`talentIntelligencePolicyDefaults`, `talentIntelligencePolicySettings`,
 *    `findTalentIntelligencePolicySetting`), because a module reads a pinned version and never the defaults.
 *    A database repository may import `findTalentIntelligencePolicySetting`: it reads a setting's limits to
 *    bound what a door answers, and a limit is the database's own table, not a default. Rule 5 below keeps
 *    it to limits. A namespace import (`import * as`) of the catalogue's module or of `@provena/domain` is
 *    refused the same way, because it carries every catalogue name;
 * 5. a read of a setting's `.default`, which no module needs: a repository reads `.minimum` and `.maximum`.
 *    The domain's own settings field names (`minCompanyStints`, `maxAgeYears`, ...) are matched exactly as
 *    well as by the words of the column name.
 *
 * What it cannot see is a bare number that has no name (`slice(0, 2)`): the behavioural vectors of each
 * setting cover that. Constants that are not policy defaults (a provider's result clamp, a timeout, a
 * privacy period) are kept on purpose and do not match a setting's words and default together.
 *
 * Findings that exist today in a file this change did not write are listed in `knownExceptions` with the
 * reason. The test fails on a finding that is not listed, and on a listed one that no longer exists, so a
 * list entry is removed in the change that wires the constant to the policy.
 */

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

/** The directories the modules' source lives in, relative to the repository root. */
const moduleDirectories = [
  "packages/domain/src/talent-intelligence",
  "packages/application/src/talent-intelligence",
  "packages/database/src/talent-intelligence",
  "apps/workflows/src/inngest",
] as const;

/** The workflow files of the talent intelligence jobs; the other functions of the directory are not scanned. */
const workflowFiles: ReadonlySet<string> = new Set([
  "apps/workflows/src/inngest/compute-tenure-baselines.ts",
  "apps/workflows/src/inngest/derive-person-career-facts.ts",
  "apps/workflows/src/inngest/project-outcome-events.ts",
  "apps/workflows/src/inngest/rank-role-target-companies.ts",
  "apps/workflows/src/inngest/refresh-person-profile.ts",
  "apps/workflows/src/inngest/refresh-talent-pool.ts",
  "apps/workflows/src/inngest/run-role-talent-study.ts",
  "apps/workflows/src/inngest/sweep-talent-intelligence.ts",
]);

/** The three files that hold the catalogue and the policy's own door. */
const policyFiles: ReadonlySet<string> = new Set([
  "packages/domain/src/talent-intelligence/policy.ts",
  "packages/application/src/talent-intelligence/policy.ts",
  "packages/database/src/talent-intelligence/policy-repository.ts",
]);

/** A file of those directories is module code when it is not a test or a vector file and not the policy's own. */
function isModuleFile(relativePath: string): boolean {
  if (
    !relativePath.endsWith(".ts") ||
    /\.test\.|\.vectors\./u.test(relativePath) ||
    policyFiles.has(relativePath)
  ) {
    return false;
  }
  if (relativePath.startsWith("apps/workflows/src/inngest/")) {
    return workflowFiles.has(relativePath);
  }
  return true;
}

/** Whether a catalogue import is a database repository reading a limit. */
function mayImportLimitReader(relativePath: string): boolean {
  return /^packages\/database\/src\/talent-intelligence\/[^/]+-repository\.ts$/u.test(
    relativePath,
  );
}

const moneyAmounts: ReadonlySet<string> = new Set(
  talentIntelligencePolicySettings.flatMap((setting) =>
    setting.kind === "integer" && setting.unit === "micro_usd"
      ? [setting.default].filter((amount) => amount >= 40_000_000).map(String)
      : [],
  ),
);

const catalogueNames: ReadonlySet<string> = new Set([
  "talentIntelligencePolicyDefaults",
  "talentIntelligencePolicySettings",
  "findTalentIntelligencePolicySetting",
]);

/** A namespace import of either carries every catalogue name, so it is refused like the names. */
const catalogueModules = /(?:^|\/)policy(?:\.ts)?$|^@provena\/domain$/u;

const ignoredWords: ReadonlySet<string> = new Set([
  "micro",
  "usd",
  "max",
  "min",
  "per",
  "percent",
  "count",
  "days",
  "json",
]);

/** `reject`, `rejects`: a trailing s does not make a word another word. */
function stem(word: string): string {
  return word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;
}

function wordsOf(identifier: string): ReadonlySet<string> {
  return new Set(
    identifier
      .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/u)
      .filter((word) => word !== "")
      .map(stem),
  );
}

/**
 * The names the domain's settings types give a setting, for the settings that have one. An identifier of
 * exactly this name that is assigned the setting's default is the same hard-coded number whatever the
 * column's longer name says.
 */
const settingFieldNames: Readonly<Record<string, readonly string[]>> = {
  company_as_of_headcount_tolerance_months: ["headcountToleranceMonths"],
  company_early_joiner_before_stage_rank: ["earlyJoinerBeforeStageRank"],
  company_early_joiner_headcount_under: ["earlyJoinerHeadcountUnder"],
  tenure_baseline_max_age_years: ["maxAgeYears"],
  tenure_baseline_min_company_stints: ["minCompanyStints"],
  tenure_baseline_min_size_band_stints: ["minSizeBandStints"],
  tenure_longer_from_percent: ["longerFromPercent"],
  tenure_much_longer_from_percent: ["muchLongerFromPercent"],
  tenure_typical_from_percent: ["typicalFromPercent"],
};

const namedDefaults = talentIntelligencePolicySettings.flatMap((setting) =>
  setting.kind === "integer"
    ? [
        {
          key: setting.key,
          value: setting.default,
          words: setting.key
            .split("_")
            .filter((word) => !ignoredWords.has(word))
            .map(stem),
          fieldNames: settingFieldNames[setting.key] ?? [],
        },
      ]
    : [],
);

interface PolicyLiteralFinding {
  readonly file: string;
  readonly line: number;
  /** The rule and what it saw, without the source text. */
  readonly what: string;
}

function digitTokens(text: string): readonly string[] {
  return Array.from(text.matchAll(/\d(?:[\d_,]*\d)?/gu), (match) =>
    match[0].replace(/[_,]/gu, ""),
  );
}

function nameOf(node: ts.PropertyName | ts.BindingName): string | null {
  if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) return node.text;
  return null;
}

/** The expression under `as`, `satisfies`, parentheses and `Object.freeze(...)`. */
function unwrap(node: ts.Expression): ts.Expression {
  let expression = node;
  for (;;) {
    if (
      ts.isAsExpression(expression) ||
      ts.isParenthesizedExpression(expression) ||
      ts.isSatisfiesExpression(expression)
    ) {
      expression = expression.expression;
    } else if (
      ts.isCallExpression(expression) &&
      ts.isPropertyAccessExpression(expression.expression) &&
      ts.isIdentifier(expression.expression.expression) &&
      expression.expression.expression.text === "Object" &&
      expression.expression.name.text === "freeze" &&
      expression.arguments.length === 1
    ) {
      expression = expression.arguments[0]!;
    } else {
      return expression;
    }
  }
}

function numericValue(node: ts.Expression): number | null {
  const expression = unwrap(node);
  return ts.isNumericLiteral(expression) ? Number(expression.text) : null;
}

/** Every policy literal one module file holds. Pure, so the planted cases below run it on a string. */
function findPolicyLiterals(
  file: string,
  sourceText: string,
): readonly PolicyLiteralFinding[] {
  const source = ts.createSourceFile(
    file,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const found: PolicyLiteralFinding[] = [];
  const add = (node: ts.Node, what: string) => {
    found.push({
      file,
      line:
        source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      what,
    });
  };
  const visit = (node: ts.Node, insideDefaults = false): void => {
    if (ts.isNumericLiteral(node) || ts.isBigIntLiteral(node)) {
      const digits = ts.isBigIntLiteral(node)
        ? node.text.replace(/n$/u, "")
        : node.text;
      if (moneyAmounts.has(String(Number(digits)))) {
        add(node, `money amount ${Number(digits)}`);
      }
    } else if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      for (const token of digitTokens(node.text)) {
        if (moneyAmounts.has(token)) add(node, `money amount ${token} in text`);
      }
    }
    let nested = insideDefaults;
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      /Defaults$/u.test(nameOf(node.name) ?? "") &&
      ts.isObjectLiteralExpression(unwrap(node.initializer))
    ) {
      add(node, `declares ${nameOf(node.name)}, a table of policy defaults`);
      nested = true;
    }
    if (
      !nested &&
      (ts.isPropertyAssignment(node) ||
        ts.isVariableDeclaration(node) ||
        ts.isPropertyDeclaration(node)) &&
      node.initializer !== undefined
    ) {
      const name = nameOf(node.name);
      const value = numericValue(node.initializer);
      if (name !== null && value !== null) {
        const words = wordsOf(name);
        for (const setting of namedDefaults) {
          if (
            setting.value === value &&
            (setting.fieldNames.includes(name) ||
              setting.words.every((word) => words.has(word)))
          ) {
            add(node, `${name} = ${value} is the default of ${setting.key}`);
          }
        }
      }
    }
    if (
      (ts.isPropertyAccessExpression(node) && node.name.text === "default") ||
      (ts.isElementAccessExpression(node) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        node.argumentExpression.text === "default")
    ) {
      add(node, "reads a setting's default");
    }
    if (
      ts.isImportDeclaration(node) &&
      node.importClause?.namedBindings &&
      ts.isNamespaceImport(node.importClause.namedBindings) &&
      catalogueModules.test(
        ts.isStringLiteralLike(node.moduleSpecifier)
          ? node.moduleSpecifier.text
          : "",
      )
    ) {
      add(node, "imports the catalogue's module as a namespace");
    }
    if (ts.isImportDeclaration(node) && node.importClause?.namedBindings) {
      const bindings = node.importClause.namedBindings;
      if (ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const imported = (element.propertyName ?? element.name).text;
          if (
            catalogueNames.has(imported) &&
            !(
              imported === "findTalentIntelligencePolicySetting" &&
              mayImportLimitReader(file)
            )
          ) {
            add(element, `imports the catalogue's ${imported}`);
          }
        }
      }
    }
    ts.forEachChild(node, (child) => visit(child, nested));
  };
  visit(source);
  return found;
}

async function walk(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      return entry.isDirectory() ? walk(entryPath) : [entryPath];
    }),
  );
  return nested.flat();
}

async function moduleFiles(): Promise<readonly string[]> {
  const files = (
    await Promise.all(
      moduleDirectories.map((directory) =>
        walk(path.join(repositoryRoot, directory)),
      ),
    )
  ).flat();
  return files
    .map((file) =>
      path.relative(repositoryRoot, file).split(path.sep).join("/"),
    )
    .filter(isModuleFile)
    .sort();
}

/**
 * Policy defaults that module code in a file this change did not write still holds, found when this test was
 * added. Each is to be wired to the policy by the change that next touches it; none is read by a running
 * door in place of the pinned version, because the doors read the version row.
 */
interface KnownException {
  readonly file: string;
  readonly what: string;
  readonly reason: string;
}

const knownExceptions: readonly KnownException[] = [];

describe("talent intelligence policy literals", () => {
  it("finds no policy default in the modules' source beyond the listed exceptions", async () => {
    const files = await moduleFiles();
    assert.ok(files.length > 15, "the modules' source is found");
    assert.ok(
      files.includes("apps/workflows/src/inngest/compute-tenure-baselines.ts"),
      "the tenure baselines job is scanned",
    );
    const findings: PolicyLiteralFinding[] = [];
    for (const file of files) {
      findings.push(
        ...findPolicyLiterals(
          file,
          await readFile(path.join(repositoryRoot, file), "utf8"),
        ),
      );
    }
    const key = (finding: { file: string; what: string }) =>
      `${finding.file} ${finding.what}`;
    const listed = new Set(knownExceptions.map(key));
    const unexpected = findings
      .filter((finding) => !listed.has(key(finding)))
      .map((finding) => `${finding.file}:${finding.line} ${finding.what}`);
    assert.deepEqual(unexpected, [], "a policy default is written in a module");
    const seen = new Set(findings.map(key));
    assert.deepEqual(
      knownExceptions.filter((exception) => !seen.has(key(exception))),
      [],
      "a listed exception no longer exists and is removed",
    );
  });

  it("never scans the policy catalogue itself, a test, or another job", () => {
    assert.equal(
      isModuleFile("packages/domain/src/talent-intelligence/policy.ts"),
      false,
    );
    assert.equal(
      isModuleFile("packages/application/src/talent-intelligence/policy.ts"),
      false,
    );
    assert.equal(
      isModuleFile(
        "packages/database/src/talent-intelligence/policy-repository.ts",
      ),
      false,
    );
    assert.equal(
      isModuleFile("packages/domain/src/talent-intelligence/x.test.ts"),
      false,
    );
    assert.equal(
      isModuleFile(
        "packages/domain/src/talent-intelligence/tenure-baseline.vectors.json",
      ),
      false,
    );
    assert.equal(
      isModuleFile(
        "packages/domain/src/talent-intelligence/tenure-baseline.ts",
      ),
      true,
    );
    assert.equal(
      isModuleFile(
        "packages/database/src/talent-intelligence/tenure-baseline-repository.ts",
      ),
      true,
    );
    assert.equal(
      isModuleFile("apps/workflows/src/inngest/compute-tenure-baselines.ts"),
      true,
    );
    assert.equal(
      isModuleFile("apps/workflows/src/inngest/dispatch-outbox.ts"),
      false,
    );
  });
});

describe("a planted policy literal", () => {
  const find = (text: string, file = "planted.ts") =>
    findPolicyLiterals(file, text).map((finding) => finding.what);

  it("is found as a money amount in any digit form", () => {
    for (const written of [
      "50_000_000",
      "50000000",
      "5e7",
      "0x2FAF080",
      "50_000_000n",
    ]) {
      assert.deepEqual(
        find(`const limit = ${written};`),
        ["money amount 50000000"],
        written,
      );
    }
    assert.deepEqual(find('const sql = "where cap > 50,000,000";'), [
      "money amount 50000000 in text",
    ]);
    assert.deepEqual(find("const sql = `cap ${x} 40_000_000`;"), [
      "money amount 40000000 in text",
    ]);
    assert.deepEqual(find("const ceiling = 10_000_000_000;"), []);
  });

  it("is found when a name that says what the setting is gets the setting's default", () => {
    assert.deepEqual(find("const tenureBaselineMinCompanyStints = 10;"), [
      "tenureBaselineMinCompanyStints = 10 is the default of tenure_baseline_min_company_stints",
    ]);
    assert.deepEqual(find("const rule = { tenureBaselineMaxAgeYears: 6 };"), [
      "tenureBaselineMaxAgeYears = 6 is the default of tenure_baseline_max_age_years",
    ]);
    assert.deepEqual(find("const tenure_typical_from_percent = 75 as const;"), [
      "tenure_typical_from_percent = 75 is the default of tenure_typical_from_percent",
    ]);
    assert.deepEqual(find("class A { tenureLongerFromPercent = 125; }"), [
      "tenureLongerFromPercent = 125 is the default of tenure_longer_from_percent",
    ]);
  });

  it("is found when the domain's own settings field name gets the setting's default", () => {
    assert.deepEqual(find("const minCompanyStints = 10;"), [
      "minCompanyStints = 10 is the default of tenure_baseline_min_company_stints",
    ]);
    assert.deepEqual(
      find("const settings = { minCompanyStints: 10, minSizeBandStints: 30 };"),
      [
        "minCompanyStints = 10 is the default of tenure_baseline_min_company_stints",
        "minSizeBandStints = 30 is the default of tenure_baseline_min_size_band_stints",
      ],
    );
    assert.deepEqual(
      find("class A { maxAgeYears = 6; typicalFromPercent = 75; }"),
      [
        "maxAgeYears = 6 is the default of tenure_baseline_max_age_years",
        "typicalFromPercent = 75 is the default of tenure_typical_from_percent",
      ],
    );
    assert.deepEqual(find("const minCompanyStints = 11;"), []);
    assert.deepEqual(find("const minCompanyStints = policy.minCompany;"), []);
  });

  it("is found as a table of defaults, once, whatever is inside it", () => {
    assert.deepEqual(
      find(
        "export const tenureDefaults = { minCompanyStints: 10, other: 3 } as const;",
      ),
      ["declares tenureDefaults, a table of policy defaults"],
    );
    assert.deepEqual(
      find("export const tenureDefaults = Object.freeze({ minimum: 10 });"),
      ["declares tenureDefaults, a table of policy defaults"],
    );
  });

  it("is found when a module imports the catalogue", () => {
    assert.deepEqual(
      find(
        'import { talentIntelligencePolicyDefaults as defaults } from "@provena/domain";',
      ),
      ["imports the catalogue's talentIntelligencePolicyDefaults"],
    );
    assert.deepEqual(
      find('import { talentIntelligencePolicySettings } from "./policy.ts";'),
      ["imports the catalogue's talentIntelligencePolicySettings"],
    );
    assert.deepEqual(
      find(
        'import { findTalentIntelligencePolicySetting } from "@provena/domain";',
        "packages/domain/src/talent-intelligence/x.ts",
      ),
      ["imports the catalogue's findTalentIntelligencePolicySetting"],
    );
  });

  it("is found when a module reads a setting's default, whatever the file", () => {
    for (const file of [
      "planted.ts",
      "packages/database/src/talent-intelligence/x-repository.ts",
    ]) {
      assert.deepEqual(
        find("const value = setting.default;", file),
        ["reads a setting's default"],
        file,
      );
      assert.deepEqual(
        find('const value = setting["default"];', file),
        ["reads a setting's default"],
        file,
      );
    }
    assert.deepEqual(
      find("const low = setting.minimum + setting.maximum;"),
      [],
    );
  });

  it("is found when a module imports the catalogue as a namespace", () => {
    assert.deepEqual(find('import * as policy from "./policy.ts";'), [
      "imports the catalogue's module as a namespace",
    ]);
    assert.deepEqual(find('import * as domain from "@provena/domain";'), [
      "imports the catalogue's module as a namespace",
    ]);
    assert.deepEqual(find('import * as path from "node:path";'), []);
  });

  it("lets a database repository read a limit", () => {
    assert.deepEqual(
      find(
        'import { findTalentIntelligencePolicySetting } from "@provena/domain";',
        "packages/database/src/talent-intelligence/x-repository.ts",
      ),
      [],
    );
    assert.deepEqual(
      find(
        'import { talentIntelligencePolicyDefaults } from "@provena/domain";',
        "packages/database/src/talent-intelligence/x-repository.ts",
      ),
      ["imports the catalogue's talentIntelligencePolicyDefaults"],
    );
  });

  it("is not confused by a number that is not a policy default", () => {
    assert.deepEqual(
      find(
        [
          "const timeoutMilliseconds = 300_000;",
          "const tenureBaselineMinCompanyStints = policy.tenure_baseline_min_company_stints;",
          "const tenureBaselineMinCompanyStints = 11;",
          "const microUsdPerUsd = 1_000_000;",
          "const searchResultClamp = 100;",
          "// const cap = 50_000_000;",
        ].join("\n"),
      ),
      [],
    );
  });
});
