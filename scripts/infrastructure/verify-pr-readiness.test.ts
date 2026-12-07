import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  READINESS_FIELDS,
  exemptionReason,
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
    '"Lesson" still holds the template slot <reason>. Replace it, or put real markup in backticks.',
  ]);
  assert.match(
    readinessProblems(body({ "Tests added": "None" }), [])[0] ?? "",
    /says only "None"\. Add the reason/u,
  );
  assert.deepEqual(
    readinessProblems(
      body({
        "Tests added":
          "`Array<string>` parser in <details><summary>a.test.ts</summary>",
      }),
      [],
    ),
    [],
  );
  assert.deepEqual(readinessProblems(body({ "Out of scope": "N/A" }), []), []);
  for (const [field, value] of [
    ["Tests added", "None:"],
    ["Lesson", "N/A:"],
    ["Planning", "Not needed:"],
    ["Browser evidence", "Not user-visible:"],
  ] as const)
    assert.deepEqual(readinessProblems(body({ [field]: value }), []), [
      `"${field}" ends at a colon. Write the reason after it.`,
    ]);
  assert.match(
    readinessProblems(body({ Planning: "Not needed" }), [])[0] ?? "",
    /says only "Not needed"/u,
  );
});

test("a review whose final pass is not clean fails", () => {
  for (const review of [
    "Not run: no subagent in this host.",
    "1 round; 1 blocking finding left open.",
    'Not run: no reviewer subagent in this host, so there is no "No material finding" pass yet.',
    "Pending: No material finding expected.",
  ])
    assert.match(
      readinessProblems(body({ Review: review }), []).join("\n"),
      /clean final pass/u,
    );
});

test("a review that opens with its clean result passes", () => {
  assert.deepEqual(
    readinessProblems(
      body({ Review: "Final pass: No material finding, on round 2." }),
      [],
    ),
    [],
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
    /ends at a colon/u,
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

test("a user-visible change whose evidence says the browser check did not happen fails", () => {
  const uploaded =
    "Uploaded to [PRO-1](https://example.invalid/PRO-1): empty state, phone and desktop.";
  for (const browser of [
    "N/A: no Docker in this session, so phone and desktop widths are unchecked.",
    "Not run: phone and desktop pending a Docker host.",
    "Pending: phone and desktop.",
  ])
    assert.match(
      readinessProblems(body({ "Browser evidence": browser }, uploaded), [
        component,
      ]).join("\n"),
      /must name the phone and desktop widths/u,
      browser,
    );
  const checked = {
    "Browser evidence":
      "Empty state at phone (390x844) and desktop (1280x800).",
  };
  for (const visual of ["Not captured: no browser lane.", "Pending", "None"])
    assert.match(
      readinessProblems(body(checked, visual), [component]).join("\n"),
      /## Visual evidence/u,
      visual,
    );
});

test("everything in the web app but tests and Markdown is user-visible, as is the home page", () => {
  const cases: [string, boolean][] = [
    [component, true],
    ["apps/web/src/app/globals.css", true],
    ["apps/web/messages/en.json", true],
    ["apps/web/public/logo.svg", true],
    ["apps/web/src/app/favicon.ico", true],
    ["landing-page/styles.css", true],
    ["landing-page/index.html", true],
    ["landing-page/assets/amber.webp", true],
    ["landing-page/README.md", false],
    ["apps/web/package.json", true],
    ["apps/web/next.config.ts", true],
    ["apps/web/postcss.config.mjs", true],
    ["apps/web/e2e/roles-dashboard.spec.ts", false],
    ["apps/web/AGENTS.md", false],
    ["apps/web/src/features/example/example-card.test.tsx", false],
    ["apps/web/src/test/render.tsx", false],
    ["apps/web/src/features/example/actions.ts", true],
    ["apps/web/src/features/v2/triage/components/use-triage-format.ts", true],
    [
      "apps/web/src/features/autonomous-sourcing/autonomous-sourcing-activity-view-model.ts",
      true,
    ],
    ["apps/web/src/features/chat/runtime/use-agent-turn.ts", true],
    ["apps/web/src/components/product/use-navigation-badges.ts", true],
    ["apps/web/src/features/x/view-model.test.ts", false],
    ["apps/web/src/features/v2/shell/nav-items.ts", true],
    ["apps/web/src/i18n/formats.ts", true],
    ["apps/web/src/lib/utils.ts", true],
    [
      "apps/web/src/app/api/chat/conversations/[conversationId]/jobs/route.ts",
      true,
    ],
    ["apps/web/src/app/(workspace)/roles/route.ts", true],
    ["apps/web/src/app/route.ts", true],
    ["apps/web/src/app/landing-assets/[...asset]/route.ts", true],
    ["apps/web/src/server/agent-chat-model.ts", true],
    ["apps/web/src/features/calcom/calcom-callback.server.ts", true],
    [
      "apps/web/src/features/autonomous-sourcing/autonomous-sourcing-cap-actions.ts",
      true,
    ],
    ["apps/web/src/proxy.ts", true],
    ["apps/web/src/instrumentation-client.ts", true],
    ["apps/web/src/instrumentation.ts", true],
    ["apps/web/src/observability.ts", true],
    ["apps/web/src/sentry.server.config.ts", true],
    ["apps/web/src/features/example/components/card.test.ts", false],
    ["apps/workflows/src/inngest/a.ts", false],
    ["docs/architecture/web-application.md", false],
  ];
  for (const [path, visible] of cases)
    assert.equal(isUserVisible(path), visible, path);
});

test("the workflow reruns on body edits and never puts the body in shell text", () => {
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
  const run = workflow.slice(workflow.indexOf("        run: |"));
  assert.doesNotMatch(run, /\$\{\{/u);
  assert.match(run, /^ {10}printf '%s' "\$\{PR_BODY\}" > "\$\{body_file\}"$/mu);
  assert.match(
    run,
    /^ {10}node scripts\/infrastructure\/verify-pr-readiness\.ts --body-file "\$\{body_file\}" --base "\$\{PR_BASE_SHA\}" --head "\$\{PR_HEAD_SHA\}" --draft "\$\{PR_DRAFT\}" --created-at "\$\{PR_CREATED_AT\}" --author "\$\{PR_AUTHOR\}" --format github$/mu,
  );
  for (const [name, field] of [
    ["PR_CREATED_AT", "created_at"],
    ["PR_AUTHOR", "user\\.login"],
  ])
    assert.match(
      workflow,
      new RegExp(
        `^ {10}${name}: \\$\\{\\{ github\\.event\\.pull_request\\.${field} \\}\\}$`,
        "mu",
      ),
      name,
    );
  assert.match(
    workflow,
    /^ {4}branches-ignore:\n {6}- production-release\n {4}types:$/mu,
  );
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

function cli(args: string[]) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: "utf8",
  });
}

test("the CLI reads a body file, fails a ready PR and only warns on a draft", () => {
  const directory = mkdtempSync(join(tmpdir(), "provena-pr-readiness-"));
  try {
    const filled = join(directory, "filled.md");
    const template = join(directory, "template.md");
    const blank = join(directory, "blank.md");
    writeFileSync(filled, body());
    writeFileSync(template, read(".github/PULL_REQUEST_TEMPLATE.md"));
    writeFileSync(blank, "");
    const range = ["--base", "HEAD", "--head", "HEAD"];

    const passed = cli(["--", "--body-file", filled, ...range]);
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /every Readiness line holds/u);

    const failed = cli(["--body-file", template, ...range]);
    assert.equal(failed.status, 1);
    assert.match(failed.stdout, /^error: "Planning" is not filled in\.$/mu);

    const draft = cli(["--body-file", template, ...range, "--draft", "true"]);
    assert.equal(draft.status, 0);
    assert.match(draft.stdout, /^warning: /mu);

    const ready = cli(["--body-file", template, ...range, "--draft", "false"]);
    assert.equal(ready.status, 1);

    const annotated = cli([
      "--body-file",
      blank,
      ...range,
      "--format",
      "github",
    ]);
    assert.equal(annotated.status, 1);
    assert.match(annotated.stdout, /^::error title=PR readiness::Add the /mu);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test("the CLI fails closed on an unknown range and rejects bad arguments", () => {
  const directory = mkdtempSync(join(tmpdir(), "provena-pr-readiness-"));
  try {
    const filled = join(directory, "filled.md");
    writeFileSync(filled, body());
    const unknown = cli([
      "--body-file",
      filled,
      "--base",
      "no-such-ref",
      "--head",
      "HEAD",
    ]);
    assert.equal(unknown.status, 1);
    assert.match(
      unknown.stdout,
      /Could not (?:read the commits|list the files changed)/u,
    );

    for (const args of [
      ["--body"],
      ["--base", "HEAD"],
      ["--body-file", filled, "--draft", "yes"],
      ["--body-file", filled, "--format", "json"],
      ["--body-file", join(directory, "missing.md")],
    ])
      assert.equal(cli(args).status, 2, args.join(" "));
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test("the pr:readiness package command runs the check under tsx", () => {
  const scripts = (
    JSON.parse(read("package.json")) as {
      readonly scripts: Record<string, string>;
    }
  ).scripts;
  const [runner, entry, ...rest] = (scripts["pr:readiness"] ?? "").split(" ");
  assert.equal(runner, "tsx");
  assert.deepEqual(rest, []);
  const directory = mkdtempSync(join(tmpdir(), "provena-pr-readiness-"));
  try {
    const template = join(directory, "template.md");
    writeFileSync(template, read(".github/PULL_REQUEST_TEMPLATE.md"));
    const result = spawnSync(
      join(root, "node_modules/.bin/tsx"),
      [entry ?? "", "--", "--body-file", template, "--base", "HEAD"],
      { cwd: root, encoding: "utf8" },
    );
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /^error: "Review" is not filled in\.$/mu);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test("evidence written as a bullet list is judged by its first item", () => {
  const listed = body(
    {
      "Browser evidence":
        "\n  - Empty state at phone (390x844)\n  - Empty state at desktop (1280x800)",
    },
    "- Phone (390x844): [PRO-12](https://example.invalid/PRO-12)\n- Desktop (1280x800): [PRO-12](https://example.invalid/PRO-12)",
  );
  assert.deepEqual(readinessProblems(listed, [component]), []);
  const notCaptured = body(
    { "Browser evidence": "Empty state at phone and desktop." },
    "- Not captured: no browser lane.",
  );
  assert.match(
    readinessProblems(notCaptured, [component]).join("\n"),
    /## Visual evidence/u,
  );
});

test("honest evidence that opens with a plain No passes", () => {
  assert.deepEqual(
    readinessProblems(
      body(
        {
          Review: "No findings in round 2; final pass: No material finding.",
          "Browser evidence":
            "No console errors: empty state at phone (390x844) and desktop (1280x800).",
        },
        "No before shot (new screen); after: [PRO-12](https://example.invalid/PRO-12), phone and desktop.",
      ),
      [component],
    ),
    [],
  );
});

test("N/A in any spelling, judged on the first line, still means not done", () => {
  for (const visual of [
    "N/A (no Linear upload access in this session)",
    "N/A - no Docker",
    "N/A, screenshots pending",
    "N/A\nNo screenshots this time.",
    "None (no upload access)",
    "**N/A**",
    "`N/A`",
    "*N/A*",
    "_N/A_",
  ])
    assert.match(
      readinessProblems(
        body(
          {
            "Browser evidence":
              "Empty state at phone (390x844) and desktop (1280x800).",
          },
          visual,
        ),
        [component],
      ).join("\n"),
      /## Visual evidence/u,
      visual,
    );
  assert.match(
    readinessProblems(
      body({
        "Browser evidence":
          "N/A - no Docker in this session, so phone and desktop widths are unchecked.",
      }),
      [component],
    ).join("\n"),
    /must name the phone and desktop widths/u,
  );
  assert.deepEqual(
    readinessProblems(
      body(
        {
          "Browser evidence":
            "Nothing regressed: empty state at phone (390x844) and desktop (1280x800).",
        },
        "Narrow and wide shots on [PRO-12](https://example.invalid/PRO-12).",
      ),
      [component],
    ),
    [],
  );
});

test("real markup named in evidence is not a template slot", () => {
  assert.deepEqual(
    readinessProblems(
      body({
        "Browser evidence":
          "N/A: focus stays in the <dialog> and its <button>, checked in unit tests.",
      }),
      [],
    ),
    [],
  );
});

test("Review needs the final-pass form, and a state named Pending is evidence", () => {
  for (const review of [
    'Reviewer subagent unavailable in this host, so there is no "No material finding" pass yet.',
    "No material finding.",
  ])
    assert.match(
      readinessProblems(body({ Review: review }), []).join("\n"),
      /Final pass: No material finding/u,
      review,
    );
  assert.deepEqual(
    readinessProblems(
      body(
        {
          "Browser evidence":
            "Pending, approved and rejected states at phone (390x844) and desktop (1280x800).",
        },
        "Pending state, phone and desktop: [PRO-12](https://example.invalid/PRO-12)",
      ),
      [component],
    ),
    [],
  );
});

const revertCommit =
  'Revert "Show the roles screen"\n\nThis reverts commit 0123456789abcdef0123456789abcdef01234567.\n';
const revertMerge =
  'Revert "Merge pull request #1201"\n\nThis reverts commit 0123456789abcdef0123456789abcdef01234567, reversing\nchanges made to 89abcdef0123456789abcdef0123456789abcdef.\n';

test("a dependency bot's update and a GitHub revert are not checked", () => {
  for (const bot of ["dependabot[bot]", "renovate[bot]"])
    assert.match(exemptionReason("", bot, []) ?? "", /dependency bot/u, bot);
  for (const author of ["Copilot", "some-coding-agent[bot]", "octocat"])
    assert.equal(exemptionReason(body(), author, []), null, author);
  for (const revert of [
    "Reverts provena-eng/provena-os#1201",
    "Reverts provena-eng/provena-os#1201\r\n\r\nBroke the roles screen at phone width.",
  ])
    for (const commits of [[revertCommit], [revertMerge, revertCommit]])
      assert.match(
        exemptionReason(revert, "octocat", commits) ?? "",
        /revert/u,
        revert,
      );
  for (const checked of [
    body(),
    "This reverts provena-eng/provena-os#1201 and adds a guard.",
    "Reverts #1201",
  ])
    assert.equal(
      exemptionReason(checked, "octocat", [revertCommit]),
      null,
      checked,
    );
  // A revert body is not enough: every commit must be a git revert.
  for (const commits of [
    [],
    [revertCommit, "fix(roles): keep the empty state\n"],
    ["Revert the roles screen by hand\n"],
  ])
    assert.equal(
      exemptionReason(
        "Reverts provena-eng/provena-os#1201",
        "octocat",
        commits,
      ),
      null,
      commits.join("|"),
    );
});

test("the CLI reports an exempt pull request without checking it", () => {
  const directory = mkdtempSync(join(tmpdir(), "provena-pr-readiness-"));
  try {
    const template = join(directory, "template.md");
    writeFileSync(template, read(".github/PULL_REQUEST_TEMPLATE.md"));
    const range = ["--base", "HEAD", "--head", "HEAD"];
    const result = cli([
      "--body-file",
      template,
      ...range,
      "--author",
      "dependabot[bot]",
    ]);
    assert.equal(result.status, 0, result.stdout);
    assert.match(result.stdout, /^PR readiness: not checked: /mu);
    assert.equal(
      cli([
        "--body-file",
        template,
        ...range,
        "--author",
        "some-coding-agent[bot]",
      ]).status,
      1,
    );
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

const fixtureEnvironment = {
  PATH: "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

function fixtureGit(
  cwd: string,
  args: string[],
  date = "2026-12-01T00:00:00Z",
) {
  const result = spawnSync(
    "git",
    [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      ...args,
    ],
    {
      cwd,
      encoding: "utf8",
      env: {
        ...fixtureEnvironment,
        HOME: cwd,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test("a pull request opened before the check reached main is advised, not failed", () => {
  const directory = mkdtempSync(join(tmpdir(), "provena-pr-readiness-"));
  try {
    const repository = join(directory, "repository");
    const template = join(directory, "template.md");
    writeFileSync(template, read(".github/PULL_REQUEST_TEMPLATE.md"));
    fixtureGit(directory, ["init", "-q", "-b", "main", repository]);
    writeFileSync(join(repository, "README.md"), "fixture\n");
    fixtureGit(repository, ["add", "README.md"]);
    fixtureGit(repository, ["commit", "-q", "-m", "start"]);
    const before = fixtureGit(repository, ["rev-parse", "HEAD"]);
    fixtureGit(repository, ["checkout", "-q", "-b", "readiness"]);
    const workflow = join(repository, ".github/workflows");
    mkdirSync(workflow, { recursive: true });
    writeFileSync(join(workflow, "pr-readiness.yml"), "name: PR readiness\n");
    fixtureGit(repository, ["add", ".github/workflows/pr-readiness.yml"]);
    fixtureGit(
      repository,
      ["commit", "-q", "-m", "add the readiness check"],
      "2026-12-02T00:00:00Z",
    );
    fixtureGit(repository, ["checkout", "-q", "main"]);
    fixtureGit(
      repository,
      [
        "merge",
        "-q",
        "--no-ff",
        "readiness",
        "-m",
        "merge the readiness check",
      ],
      "2026-12-04T00:00:00Z",
    );

    const run = (createdAt: string) =>
      spawnSync(
        process.execPath,
        [
          script,
          "--body-file",
          template,
          "--base",
          "HEAD",
          "--head",
          "HEAD",
          "--created-at",
          createdAt,
        ],
        { cwd: repository, encoding: "utf8" },
      );

    fixtureGit(repository, ["update-ref", "refs/remotes/origin/main", "main"]);
    // Opened after the check's own commit but before it merged to main.
    const grandfathered = run("2026-12-03T00:00:00Z");
    assert.equal(grandfathered.status, 0, grandfathered.stdout);
    assert.match(
      grandfathered.stdout,
      /^warning: "Planning" is not filled in\.$/mu,
    );
    assert.match(
      grandfathered.stdout,
      /opened before the readiness check reached main/u,
    );
    assert.equal(run("2026-12-05T00:00:00Z").status, 1);
    assert.equal(run("yesterday").status, 2);

    // Before the check reaches main, nothing is grandfathered.
    fixtureGit(repository, ["update-ref", "refs/remotes/origin/main", before]);
    assert.equal(run("2026-11-01T00:00:00Z").status, 1);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test("backticks, bold and numbered passes do not hide a correct answer", () => {
  for (const review of [
    "1 round. Final pass: `No material finding`.",
    "2 rounds. Final pass (round 2): No material finding.",
    "2 rounds:\n  - round 1 fixed the parser.\n  **Final pass:** No material finding.",
  ])
    assert.deepEqual(
      readinessProblems(body({ Review: review }), []),
      [],
      review,
    );
  assert.deepEqual(
    readinessProblems(
      body({
        Docs: "`No documentation change: a bug fix inside one module.`",
        "Tests added":
          "the action's Promise<void> now rejects on a refused send, in `apps/web/src/features/example/action.test.ts`.",
      }),
      [],
    ),
    [],
  );
});

test("a Readiness heading inside a fenced example is not the section", () => {
  const fenced = [
    "## Summary",
    "",
    "```markdown",
    "## Readiness",
    "",
    "- Planning:",
    "```",
    "",
    body().slice(body().indexOf("## Readiness")),
  ].join("\n");
  assert.deepEqual(readinessProblems(fenced, []), []);
});

test("emphasis and code spans do not hide N/A or a placeholder", () => {
  assert.match(
    readinessProblems(
      body(
        {
          "Browser evidence":
            "*N/A*: no Docker, so phone and desktop are unchecked.",
        },
        "Phone and desktop: [PRO-12](https://example.invalid/PRO-12)",
      ),
      [component],
    ).join("\n"),
    /must name the phone and desktop widths/u,
  );
  for (const planning of ["`TODO`", "``", "_TBD_", "`...`"])
    assert.deepEqual(
      readinessProblems(body({ Planning: planning }), []),
      ['"Planning" is not filled in.'],
      planning,
    );
  assert.deepEqual(
    readinessProblems(
      body({
        Skills: "`validating-a-change`",
        "Tests added":
          "`scripts/codex/ci_status.test.ts` covers the `user_type` flag.",
      }),
      [],
    ),
    [],
  );
});

test("the CLI exempts a revert body only when every commit is a git revert", () => {
  const directory = mkdtempSync(join(tmpdir(), "provena-pr-readiness-"));
  try {
    const repository = join(directory, "repository");
    const revert = join(directory, "revert.md");
    writeFileSync(revert, "Reverts provena-eng/provena-os#1201\n");
    fixtureGit(directory, ["init", "-q", "-b", "main", repository]);
    writeFileSync(join(repository, "card.tsx"), "export {};\n");
    fixtureGit(repository, ["add", "card.tsx"]);
    fixtureGit(repository, ["commit", "-q", "-m", "add the card"]);
    fixtureGit(repository, ["revert", "--no-edit", "HEAD"]);
    const run = (base: string) =>
      spawnSync(
        process.execPath,
        [script, "--body-file", revert, "--base", base, "--head", "HEAD"],
        { cwd: repository, encoding: "utf8" },
      );
    const reverted = run("HEAD~1");
    assert.equal(reverted.status, 0, reverted.stdout);
    assert.match(reverted.stdout, /^PR readiness: not checked: /mu);

    writeFileSync(join(repository, "card.tsx"), "export const card = 1;\n");
    fixtureGit(repository, ["add", "card.tsx"]);
    fixtureGit(repository, ["commit", "-q", "-m", "keep part of the card"]);
    const mixed = run("HEAD~2");
    assert.equal(mixed.status, 1, mixed.stdout);
    assert.match(mixed.stdout, /Add the `## Readiness` section/u);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});
