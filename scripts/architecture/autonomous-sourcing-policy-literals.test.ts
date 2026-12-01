import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { autonomousSourcingPolicySettings } from "@provena/domain";
import ts from "typescript";

/**
 * PRO-659. The autonomous sourcing engine reads every tuning number from the policy version it pinned, and
 * `packages/domain/src/autonomous-sourcing/policy.ts` is the one TypeScript file that writes a default and
 * its limits. An engine file that writes the same number again would keep working after an operator changed
 * the setting, and quietly ignore the change. This test reads the engine's source and fails on:
 *
 * 1. a money amount the policy owns (a default of at least 40 million millionths of a dollar), written in
 *    any digit form: 75_000_000, 75000000, 7.5e7, 0x47868c0, 75_000_000n, or as digits inside a string;
 * 2. a numeric literal equal to a setting's default that is assigned to a name that says what the setting
 *    is (`const learning_lines_max = 15`, `autonomousSourcingLearningLinesDefault = 15`): every significant
 *    word of the setting's column name is in the identifier;
 * 3. a constant named `...Defaults` that holds an object of numbers, which is a second table of defaults
 *    (the numbers inside it are not reported again);
 * 4. an engine import of the catalogue (`autonomousSourcingPolicyDefaults`, `autonomousSourcingPolicySettings`,
 *    `findAutonomousSourcingPolicySetting`), because the engine reads a pinned version and never the defaults.
 *
 * What it cannot see is a bare number that has no name (`slice(0, 2)`): the behavioural vectors of each
 * setting cover that. Constants that are not policy defaults (a provider's result clamp, a timeout, a privacy
 * period) are kept on purpose and do not match a setting's words and default together.
 *
 * Findings that exist today and are out of this change's scope are listed in `knownExceptions` with the
 * reason. The test fails on a finding that is not listed, and on a listed one that no longer exists, so a
 * list entry is removed in the change that wires the constant to the policy.
 */

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

/** The directories the engine's source lives in, relative to the repository root. */
const engineDirectories = [
  "packages/application/src",
  "packages/database/src",
  "apps/workflows/src/inngest",
  "packages/integrations/src/market-news",
  "packages/integrations/src/autonomous-sourcing",
  "packages/domain/src/autonomous-sourcing",
  "packages/domain/src/market-signals",
] as const;

/**
 * A file of those directories is engine code when it is not a test and, outside the engine's own domain and
 * integration directories, its name says it belongs to autonomous sourcing or the market.
 */
function isEngineFile(relativePath: string): boolean {
  if (
    !relativePath.endsWith(".ts") ||
    /\.test\.|\.vectors\./u.test(relativePath)
  ) {
    return false;
  }
  if (relativePath === "packages/domain/src/autonomous-sourcing/policy.ts") {
    return false;
  }
  if (
    relativePath.startsWith("packages/domain/src/") ||
    relativePath.startsWith("packages/integrations/src/") ||
    relativePath.startsWith("packages/application/src/autonomous-sourcing/") ||
    relativePath.startsWith("packages/database/src/autonomous-sourcing/")
  ) {
    return true;
  }
  return /\/[^/]*(?:autonomous-sourcing|market)[^/]*\.ts$/u.test(relativePath);
}

const moneyAmounts: ReadonlySet<string> = new Set(
  autonomousSourcingPolicySettings.flatMap((setting) =>
    setting.kind === "integer" && setting.unit === "micro_usd"
      ? [setting.default].filter((amount) => amount >= 40_000_000).map(String)
      : [],
  ),
);

const catalogueNames: ReadonlySet<string> = new Set([
  "autonomousSourcingPolicyDefaults",
  "autonomousSourcingPolicySettings",
  "findAutonomousSourcingPolicySetting",
]);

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

const namedDefaults = autonomousSourcingPolicySettings.flatMap((setting) =>
  setting.kind === "integer"
    ? [
        {
          key: setting.key,
          value: setting.default,
          words: setting.key
            .split("_")
            .filter((word) => !ignoredWords.has(word))
            .map(stem),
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

/** Every policy literal one engine file holds. Pure, so the planted cases below run it on a string. */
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
            setting.words.every((word) => words.has(word))
          ) {
            add(node, `${name} = ${value} is the default of ${setting.key}`);
          }
        }
      }
    }
    if (ts.isImportDeclaration(node) && node.importClause?.namedBindings) {
      const bindings = node.importClause.namedBindings;
      if (ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const imported = (element.propertyName ?? element.name).text;
          if (catalogueNames.has(imported)) {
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

async function engineFiles(): Promise<readonly string[]> {
  const files = (
    await Promise.all(
      engineDirectories.map((directory) =>
        walk(path.join(repositoryRoot, directory)),
      ),
    )
  ).flat();
  return files
    .map((file) =>
      path.relative(repositoryRoot, file).split(path.sep).join("/"),
    )
    .filter(isEngineFile)
    .sort();
}

/**
 * Policy defaults that engine code still writes, found when this test was added. Each is out of scope of
 * the change that added the test and is to be wired to the policy by a follow-up; none is read by a
 * running door in place of the pinned version, because the doors read the version row.
 *
 * A number that only coincides with a policy default is not on this list: it is a fixed bound, in
 * `fixedBounds` below.
 */
interface KnownException {
  readonly file: string;
  readonly what: string;
  readonly reason: string;
}

const notReadByADoor =
  "Only a test and its catalogue test read it; no door does, because the doors read the pinned version row. Wire it to the catalogue in a follow-up.";
const examplesCap =
  "Also the cap the learning agent's output schema holds on examples, which is the operator maximum of the setting. Wire it to the catalogue in a follow-up.";
const agentLinesCap =
  "Also the cap the learning agent's output schema holds on the agent's lines in one run, a share of the whole list the setting caps (the operator maximum of the setting is 50). Wire it to the catalogue in a follow-up.";

const knownExceptions: readonly KnownException[] = [
  {
    file: "packages/domain/src/autonomous-sourcing/company-approval.ts",
    what: "declares autonomousSourcingCompanyApprovalDefaults, a table of policy defaults",
    reason: notReadByADoor,
  },
  {
    file: "packages/domain/src/autonomous-sourcing/cycle-triggers.ts",
    what: "declares autonomousSourcingAdvanceDefaults, a table of policy defaults",
    reason: notReadByADoor,
  },
  {
    file: "packages/domain/src/autonomous-sourcing/learning-runs.ts",
    what: "declares autonomousSourcingLearningTriggerDefaults, a table of policy defaults",
    reason: notReadByADoor,
  },
  {
    file: "packages/domain/src/autonomous-sourcing/learnings.ts",
    what: "autonomousSourcingLearningExamplesDefault = 10 is the default of learning_examples_max",
    reason: examplesCap,
  },
  {
    file: "packages/domain/src/autonomous-sourcing/learnings.ts",
    what: "autonomousSourcingLearningLinesDefault = 15 is the default of learning_lines_max",
    reason: agentLinesCap,
  },
  {
    file: "packages/domain/src/autonomous-sourcing/reason-clusters.ts",
    what: "declares autonomousSourcingRejectClusterDefaults, a table of policy defaults",
    reason: notReadByADoor,
  },
  {
    file: "packages/domain/src/autonomous-sourcing/role-brain-suggestions.ts",
    what: "declares autonomousSourcingRoleBrainSuggestionDefaults, a table of policy defaults",
    reason: notReadByADoor,
  },
  {
    file: "packages/domain/src/market-signals/fit.ts",
    what: "declares marketFitDefaults, a table of policy defaults",
    reason: notReadByADoor,
  },
];

/**
 * Numbers that equal a policy default or limit by coincidence and are not tuning numbers: a fixed bound of
 * a door that no operator setting changes and that its SQL repeats. Nothing here is to be wired to the
 * policy, which is what separates this list from `knownExceptions`. An entry names the bound and the
 * place that keeps its twin in step, and is removed in the change that deletes the bound.
 */
const fixedBounds: readonly KnownException[] = [
  {
    file: "packages/domain/src/autonomous-sourcing/judge-replay.ts",
    what: "money amount 50000000",
    reason:
      "The ceiling of one judge replay's cost cap, fifty dollars. It equals the default of market_daily_cap_micro_usd by coincidence and follows no policy version. The replay's SQL repeats it, and scripts/database/autonomous-sourcing-judge-replay-catalogue.test.ts fails when the two differ.",
  },
];

describe("autonomous sourcing policy literals", () => {
  it("finds no policy default in the engine's source beyond the listed exceptions", async () => {
    const files = await engineFiles();
    assert.ok(files.length > 60, "the engine's source is found");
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
    const listed = new Set([...knownExceptions, ...fixedBounds].map(key));
    const unexpected = findings
      .filter((finding) => !listed.has(key(finding)))
      .map((finding) => `${finding.file}:${finding.line} ${finding.what}`);
    assert.deepEqual(
      unexpected,
      [],
      "a policy default is written in the engine",
    );
    const seen = new Set(findings.map(key));
    assert.deepEqual(
      [...knownExceptions, ...fixedBounds].filter(
        (exception) => !seen.has(key(exception)),
      ),
      [],
      "a listed exception or fixed bound no longer exists and is removed",
    );
  });

  it("never scans the policy catalogue itself or a test", () => {
    assert.equal(
      isEngineFile("packages/domain/src/autonomous-sourcing/policy.ts"),
      false,
    );
    assert.equal(
      isEngineFile("packages/domain/src/autonomous-sourcing/cycle-triggers.ts"),
      true,
    );
    assert.equal(
      isEngineFile("packages/domain/src/autonomous-sourcing/x.test.ts"),
      false,
    );
    assert.equal(
      isEngineFile(
        "packages/database/src/autonomous-sourcing-cycle-repository.ts",
      ),
      true,
    );
    assert.equal(
      isEngineFile("packages/database/src/sending-repository.ts"),
      false,
    );
    assert.equal(
      isEngineFile(
        "packages/application/src/autonomous-sourcing/persona-mode.ts",
      ),
      true,
    );
    assert.equal(
      isEngineFile(
        "packages/database/src/autonomous-sourcing/persona-mode-repository.ts",
      ),
      true,
    );
    assert.equal(
      isEngineFile("apps/workflows/src/inngest/advance-autonomous-sourcing.ts"),
      true,
    );
  });
});

describe("a planted policy literal", () => {
  const find = (text: string) =>
    findPolicyLiterals("planted.ts", text).map((finding) => finding.what);

  it("is found as a money amount in any digit form", () => {
    for (const written of [
      "75_000_000",
      "75000000",
      "7.5e7",
      "75e6",
      "0x47868C0",
      "75_000_000n",
    ]) {
      assert.deepEqual(
        find(`const limit = ${written};`),
        ["money amount 75000000"],
        written,
      );
    }
    assert.deepEqual(find('const sql = "where cap > 500,000,000";'), [
      "money amount 500000000 in text",
    ]);
    assert.deepEqual(find("const sql = `cap ${x} 50_000_000`;"), [
      "money amount 50000000 in text",
    ]);
    assert.deepEqual(find("const backfill = 40_000_000;"), [
      "money amount 40000000",
    ]);
    assert.deepEqual(find("const ceiling = 10_000_000_000;"), []);
  });

  it("is found when a name that says what the setting is gets the setting's default", () => {
    assert.deepEqual(find("const lowApprovalCycleCount = 2;"), [
      "lowApprovalCycleCount = 2 is the default of low_approval_cycle_count",
    ]);
    assert.deepEqual(find("const rule = { pauseQueueUndecidedMax: 150 };"), [
      "pauseQueueUndecidedMax = 150 is the default of pause_queue_undecided_max",
    ]);
    assert.deepEqual(find("const low_approval_cycle_count = 2 as const;"), [
      "low_approval_cycle_count = 2 is the default of low_approval_cycle_count",
    ]);
    assert.deepEqual(find("class A { decisionBatchMin = 10; }"), [
      "decisionBatchMin = 10 is the default of decision_batch_min",
    ]);
    assert.deepEqual(
      find("const autonomousSourcingLearningLinesDefault = 15;"),
      [
        "autonomousSourcingLearningLinesDefault = 15 is the default of learning_lines_max",
      ],
    );
  });

  it("is found as a table of defaults, once, whatever is inside it", () => {
    assert.deepEqual(
      find(
        "export const advanceDefaults = { decisionBatchMin: 10, other: 3 } as const;",
      ),
      ["declares advanceDefaults, a table of policy defaults"],
    );
  });

  it("is found as a table of defaults inside Object.freeze, with or without a cast", () => {
    for (const written of [
      "export const fooDefaults = Object.freeze({ minRejects: 3 });",
      "export const fooDefaults = Object.freeze({ minRejects: 3 } as const);",
      "export const fooDefaults = Object.freeze({ minRejects: 3 }) as const;",
      "export const fooDefaults = (Object.freeze({ minRejects: 3 }));",
      "export const fooDefaults = Object.freeze({ minRejects: 3 }) satisfies Rule;",
    ]) {
      assert.deepEqual(
        find(written),
        ["declares fooDefaults, a table of policy defaults"],
        written,
      );
    }
    assert.deepEqual(find("const lowApprovalCycleCount = Object.freeze(2);"), [
      "lowApprovalCycleCount = 2 is the default of low_approval_cycle_count",
    ]);
    assert.deepEqual(
      find("export const fooDefaults = Object.freeze(buildDefaults());"),
      [],
    );
  });

  it("is found when the engine imports the catalogue", () => {
    assert.deepEqual(
      find(
        'import { autonomousSourcingPolicyDefaults as defaults } from "@provena/domain";',
      ),
      ["imports the catalogue's autonomousSourcingPolicyDefaults"],
    );
    assert.deepEqual(
      find(
        'import { findAutonomousSourcingPolicySetting } from "./policy.ts";',
      ),
      ["imports the catalogue's findAutonomousSourcingPolicySetting"],
    );
  });

  it("is not confused by a number that is not a policy default", () => {
    assert.deepEqual(
      find(
        [
          "const timeoutMilliseconds = 300_000;",
          "const lowApprovalCycleCount = policy.low_approval_cycle_count;",
          "const lowApprovalCycleCount = 3;",
          "const decisionBatchMin = policy.decision_batch_min;",
          "const microUsdPerUsd = 1_000_000;",
          "const searchResultClamp = 100;",
          "// const cap = 75_000_000;",
        ].join("\n"),
      ),
      [],
    );
  });
});
