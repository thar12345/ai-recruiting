import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  READINESS_FIELDS,
  isUserVisible,
  parseReadiness,
  readinessProblems,
  sectionText,
} from "./verify-pr-readiness.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "scripts/infrastructure/verify-pr-readiness.ts");

function read(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

const component = "apps/web/src/features/example/example-card.tsx";

function body(
  overrides: Partial<Record<string, string>> = {},
  visual = "N/A",
): string {
  const lines: Record<string, string> = {
    Planning: "Not needed: one bounded change.",
    Skills: "`adding-a-web-action-or-page`, `writing-ui-copy-and-tokens`",
    Review:
      "2 rounds; round 1 raised 1 should-fix, fixed; final pass: No material finding.",
    "Tests added": "`apps/web/src/features/example/example-card.test.tsx`",
    "Browser evidence": "N/A: no web change.",
    Docs: "No documentation change: a bug fix.",
    Lesson: "None: not a regression.",
    "Out of scope": "None",
    ...overrides,
  };
  return [
    "## Summary",
    "",
    "- Example change.",
    "",
    "## Readiness",
    "",
    ...Object.entries(lines).map(([field, value]) => `- ${field}: ${value}`),
    "",
    "## Visual evidence",
    "",
    visual,
    "",
    "## Tracking",
    "",
    "N/A",
  ].join("\n");
}

test("the template's Readiness section lists exactly the checked fields, all unfilled", () => {
  const template = read(".github/PULL_REQUEST_TEMPLATE.md");
  const section = sectionText(template, "Readiness") ?? "";
  assert.deepEqual(
    [...parseReadiness(section).values.keys()],
    [...READINESS_FIELDS],
  );
  assert.deepEqual(
    readinessProblems(template, []),
    READINESS_FIELDS.map((field) => `"${field}" is not filled in.`),
  );
});

test("a filled body with no web change passes", () => {
  assert.deepEqual(readinessProblems(body(), ["packages/domain/src/a.ts"]), []);
});

test("a missing section is one problem that names the template", () => {
  const problems = readinessProblems("## Summary\n\n- Example.\n", []);
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? "", /PULL_REQUEST_TEMPLATE\.md/u);
});

test("CRLF bodies, template comments and bold labels parse like plain ones", () => {
  const edited = body()
    .replace("- Review:", "<!-- note -->\n- **Review:**")
    .replaceAll("\n", "\r\n");
  assert.deepEqual(readinessProblems(edited, []), []);
});

test("a missing or repeated line is reported", () => {
  const missing = body().replace(/^- Lesson:.*\n/mu, "");
  assert.deepEqual(readinessProblems(missing, []), [
    'Readiness is missing the "- Lesson:" line.',
  ]);
  const repeated = body().replace(
    "- Out of scope: None",
    "- Out of scope: None\n- Lesson: None: again.",
  );
  assert.deepEqual(readinessProblems(repeated, []), [
    '"Lesson" appears more than once in Readiness.',
  ]);
});

test("placeholders and bare negatives are not answers", () => {
  assert.deepEqual(readinessProblems(body({ Planning: "TODO" }), []), [
    '"Planning" is not filled in.',
  ]);
  assert.deepEqual(readinessProblems(body({ Lesson: "None: <reason>" }), []), [
    '"Lesson" is not filled in.',
  ]);
  assert.match(
    readinessProblems(body({ "Tests added": "None" }), [])[0] ?? "",
    /says only "None"\. Add the reason/u,
  );
  assert.deepEqual(
    readinessProblems(
      body({ "Tests added": "`Array<string>` parser in <details>a.test.ts" }),
      [],
    ),
    [],
  );
  assert.deepEqual(readinessProblems(body({ "Out of scope": "N/A" }), []), []);
});

test("a review whose final pass is not clean fails", () => {
  for (const review of [
    "Not run: no subagent in this host.",
    "1 round; 1 blocking finding left open.",
  ])
    assert.match(
      readinessProblems(body({ Review: review }), []).join("\n"),
      /clean final pass/u,
    );
});

test("Docs must carry a verdict line, and a needed change must be in the diff", () => {
  assert.match(
    readinessProblems(body({ Docs: "Unclear: is this a new gate?" }), [])[0] ??
      "",
    /maintaining-architecture-docs verdict line/u,
  );
  assert.match(
    readinessProblems(body({ Docs: "No documentation change:" }), [])[0] ?? "",
    /verdict line/u,
  );
  const needed = body({
    Docs: "Documentation change needed: `background-functions.md` group table.",
  });
  assert.match(
    readinessProblems(needed, ["apps/workflows/src/inngest/a.ts"])[0] ?? "",
    /nothing under docs\/architecture/u,
  );
  assert.deepEqual(
    readinessProblems(needed, ["docs/architecture/background-functions.md"]),
    [],
  );
  assert.deepEqual(
    readinessProblems(body({ Docs: "Not classified: tests only." }), []),
    [],
  );
});

test("a user-visible change needs phone and desktop evidence and a visual link", () => {
  const without = readinessProblems(body(), [component]);
  assert.equal(without.length, 2);
  assert.match(without[0] ?? "", /phone and desktop/u);
  assert.match(without[1] ?? "", /## Visual evidence/u);

  const checked = {
    "Browser evidence":
      "Empty and filled states at phone (390x844) and desktop (1280x800).",
  };
  assert.match(
    readinessProblems(body(checked), [component]).join("\n"),
    /Visual evidence/u,
  );
  assert.deepEqual(
    readinessProblems(
      body(
        checked,
        'Uploaded to [PRO-1](https://example.invalid/PRO-1):\n\n- Empty state, phone and desktop\n\n<img width="390" src="https://example.invalid/a.png">',
      ),
      [component],
    ),
    [],
  );
  assert.deepEqual(
    readinessProblems(
      body({
        "Browser evidence": "Not user-visible: renames a prop, same markup.",
      }),
      [component],
    ),
    [],
  );
});

test("user-visible paths are web components, styles, copy and assets, never tests", () => {
  const cases: [string, boolean][] = [
    [component, true],
    ["apps/web/src/app/globals.css", true],
    ["apps/web/messages/en.json", true],
    ["apps/web/public/logo.svg", true],
    ["apps/web/src/features/example/example-card.test.tsx", false],
    ["apps/web/src/test/render.tsx", false],
    ["apps/web/src/features/example/actions.ts", false],
    ["apps/workflows/src/inngest/a.ts", false],
    ["docs/architecture/web-application.md", false],
  ];
  for (const [path, visible] of cases)
    assert.equal(isUserVisible(path), visible, path);
});

test("the workflow reruns on body edits and passes the body only through the environment", () => {
  const workflow = read(".github/workflows/pr-readiness.yml");
  for (const type of [
    "opened",
    "edited",
    "reopened",
    "synchronize",
    "ready_for_review",
    "converted_to_draft",
  ])
    assert.match(workflow, new RegExp(`^ {6}- ${type}$`, "mu"), type);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  assert.doesNotMatch(workflow, /pull_request_target|secrets\./u);
  assert.match(
    workflow,
    /^ {10}PR_BODY: \$\{\{ github\.event\.pull_request\.body \}\}$/mu,
  );
  const runs = workflow.match(/^ {8}run: .*$/gmu) ?? [];
  assert.deepEqual(runs, [
    '        run: node scripts/infrastructure/verify-pr-readiness.ts --base "${PR_BASE_SHA}" --head "${PR_HEAD_SHA}"',
  ]);
});

test("the skill, its reference and the package script name the same check", () => {
  const skill = read(".agents/skills/opening-a-pull-request/SKILL.md");
  const reference = read(
    ".agents/skills/opening-a-pull-request/references/readiness-section.md",
  );
  for (const field of READINESS_FIELDS)
    assert.match(reference, new RegExp(`^- ${field}: `, "mu"), field);
  assert.match(skill, /pnpm pr:readiness -- --body-file/u);
  const scripts = (
    JSON.parse(read("package.json")) as {
      readonly scripts: Record<string, string>;
    }
  ).scripts;
  assert.equal(
    scripts["pr:readiness"],
    "tsx scripts/infrastructure/verify-pr-readiness.ts",
  );
});

function cli(args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env },
  });
}

test("the CLI reads a body file, fails a ready PR and only warns on a draft", () => {
  const directory = mkdtempSync(join(tmpdir(), "provena-pr-readiness-"));
  try {
    const filled = join(directory, "filled.md");
    const empty = join(directory, "empty.md");
    writeFileSync(filled, body());
    writeFileSync(empty, read(".github/PULL_REQUEST_TEMPLATE.md"));
    const range = ["--base", "HEAD", "--head", "HEAD"];

    const passed = cli(["--", "--body-file", filled, ...range]);
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /every Readiness line holds/u);

    const failed = cli(["--body-file", empty, ...range]);
    assert.equal(failed.status, 1);
    assert.match(failed.stdout, /^error: "Planning" is not filled in\.$/mu);

    const draft = cli(["--body-file", empty, ...range], { PR_DRAFT: "true" });
    assert.equal(draft.status, 0);
    assert.match(draft.stdout, /^warning: /mu);

    const annotated = cli(range, {
      PR_BODY: "",
      GITHUB_ACTIONS: "true",
    });
    assert.equal(annotated.status, 1);
    assert.match(annotated.stdout, /^::error title=PR readiness::Add the /mu);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test("the CLI fails closed on an unknown range and rejects bad arguments", () => {
  const unknown = cli(["--base", "no-such-ref", "--head", "HEAD"], {
    PR_BODY: body(),
  });
  assert.equal(unknown.status, 1);
  assert.match(unknown.stdout, /Could not list the files changed/u);

  assert.equal(cli(["--body"], { PR_BODY: body() }).status, 2);
  assert.equal(cli(["--base", "HEAD"]).status, 2);
});
