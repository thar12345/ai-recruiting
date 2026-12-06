import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * The Readiness section of `.github/PULL_REQUEST_TEMPLATE.md` records the
 * evidence that `.agents/skills/opening-a-pull-request/SKILL.md` produces. The
 * `PR readiness` workflow runs this on every pull request so one that skipped
 * the forked review, the browser evidence or the docs verdict fails visibly
 * once it is ready for review, whoever wrote its brief.
 */
export const READINESS_FIELDS = [
  "Planning",
  "Skills",
  "Review",
  "Tests added",
  "Browser evidence",
  "Docs",
  "Lesson",
  "Out of scope",
] as const;

export type ReadinessField = (typeof READINESS_FIELDS)[number];

const DOCS_VERDICTS = [
  "No documentation change:",
  "Documentation change needed:",
  "Not classified:",
] as const;

const USAGE =
  "usage: verify-pr-readiness.ts --body-file <path> [--base <rev>] [--head <rev>] [--draft true|false] [--format text|github]";
const BARE_NEGATIVE =
  /^(?:n\/?a|none|no|nothing|not applicable|not needed|not run|-+)\.?$/iu;
// A label such as "None:" or "Not needed:" with nothing after the colon.
const MISSING_REASON = /:\s*$/u;
// This is a form check, not a truth check: a line that names both widths while
// saying they were not checked still passes. The forked reviewer and the owner
// judge truth (`.agents/skills/opening-a-pull-request/references/readiness-section.md`).
// Evidence that opens with an explicit "not done" form. A plain "No" stays
// allowed, because honest evidence starts "No console errors" or "No material
// finding".
const NOT_DONE =
  /^(?:n\/?a(?![a-z0-9])|(?:none|nothing)(?=\s*(?:[:.,;(-]|$))|not (?:run|checked|captured|tested|done|yet|available|applicable)(?![a-z])|(?:pending|skipped|todo|tbd)(?=\s*(?:[:.]|$)))/iu;
const PLACEHOLDER = /^(?:todo|tbd|\.\.\.|…)$/iu;
// Template slots such as <reason> or <pr number>; HTML tags are not slots.
const TEMPLATE_SLOT = /<([a-z][a-z -]*)>/gu;
const HTML_TAGS = new Set([
  "a",
  "b",
  "br",
  "button",
  "code",
  "details",
  "dialog",
  "div",
  "em",
  "footer",
  "form",
  "header",
  "i",
  "img",
  "input",
  "kbd",
  "label",
  "li",
  "main",
  "nav",
  "ol",
  "option",
  "p",
  "section",
  "select",
  "span",
  "strong",
  "sub",
  "summary",
  "sup",
  "table",
  "td",
  "textarea",
  "th",
  "tr",
  "ul",
]);
// Web source that never renders: test helpers, server modules, API routes and
// the server-side observability setup. Other route handlers and `proxy.ts`
// stay visible, because `apps/web/src/app/route.ts` renders the public home
// page and the proxy decides which page a visitor gets.
const SERVER_ONLY_WEB_PATH =
  /^apps\/web\/src\/(?:(?:test|server|app\/api)\/|(?:instrumentation|observability|sentry\.server\.config)\.ts$)/u;
const CODE_SPAN = /`[^`\n]*`/gu;

export type ParsedReadiness = {
  readonly values: ReadonlyMap<ReadinessField, string>;
  readonly duplicates: readonly ReadinessField[];
};

/** Markdown from the GitHub editor uses CRLF; template guidance hides in comments. */
function normalizeBody(body: string): string {
  return body.replace(/\r\n?/gu, "\n").replace(/<!--[\s\S]*?-->/gu, "");
}

export function sectionText(body: string, heading: string): string | null {
  const lines = normalizeBody(body).split("\n");
  const start = lines.findIndex(
    (line) => line.replace(/\s+$/u, "") === `## ${heading}`,
  );
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^##\s/u.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}

export function parseReadiness(section: string): ParsedReadiness {
  const values = new Map<ReadinessField, string>();
  const duplicates: ReadinessField[] = [];
  let current: ReadinessField | null = null;
  for (const line of section.split("\n")) {
    const match = /^[-*]\s+([A-Za-z][A-Za-z ]*?):(.*)$/u.exec(
      line.replaceAll("**", ""),
    );
    const label = match?.[1]?.trim().toLowerCase();
    const field = READINESS_FIELDS.find(
      (candidate) => candidate.toLowerCase() === label,
    );
    if (match !== null && field !== undefined) {
      if (values.has(field)) duplicates.push(field);
      values.set(field, (match[2] ?? "").trim());
      current = field;
    } else if (current !== null) {
      values.set(current, `${values.get(current) ?? ""}\n${line}`.trim());
    }
  }
  return { values, duplicates };
}

/**
 * Paths whose change can show on screen: any web source except tests and
 * server-only code, the message catalog, static assets, and the public home
 * page that `apps/web/src/app/route.ts` renders from `landing-page/`. Counting
 * too much costs one "Not user-visible:" line; counting too little lets a
 * screen change skip its browser evidence.
 */
export function isUserVisible(path: string): boolean {
  if (/\.test\.tsx?$/u.test(path) || path.endsWith(".md")) return false;
  if (
    path.startsWith("apps/web/messages/") ||
    path.startsWith("apps/web/public/") ||
    path.startsWith("landing-page/")
  )
    return true;
  return path.startsWith("apps/web/src/") && !SERVER_ONLY_WEB_PATH.test(path);
}

function unfilledProblem(field: string, value: string): string | null {
  const prose = value.replace(CODE_SPAN, "").trim();
  if (value.trim() === "" || PLACEHOLDER.test(prose))
    return `"${field}" is not filled in.`;
  const slot = [...prose.matchAll(TEMPLATE_SLOT)].find(
    (match) => !HTML_TAGS.has(match[1] ?? ""),
  );
  return slot === undefined
    ? null
    : `"${field}" still holds the template slot ${slot[0]}. Replace it, or put real markup in backticks.`;
}

/** Reads past a leading Markdown bullet, so a list of evidence is judged by its first item. */
function admitsNotDone(text: string): boolean {
  const first = (text.trim().split("\n")[0] ?? "").trim();
  return /^-+$/u.test(first) || NOT_DONE.test(first.replace(/^[-*]\s+/u, ""));
}

function hasReason(value: string, prefix: string): boolean {
  return (
    value.toLowerCase().startsWith(prefix.toLowerCase()) &&
    value.slice(prefix.length).trim() !== ""
  );
}

export function readinessProblems(
  body: string,
  changedFiles: readonly string[],
): string[] {
  const section = sectionText(body, "Readiness");
  if (section === null)
    return [
      "Add the `## Readiness` section from .github/PULL_REQUEST_TEMPLATE.md and fill every line (.agents/skills/opening-a-pull-request/SKILL.md).",
    ];
  const { values, duplicates } = parseReadiness(section);
  const problems: string[] = [];
  for (const field of duplicates)
    problems.push(`"${field}" appears more than once in Readiness.`);
  const filled = new Map<ReadinessField, string>();
  for (const field of READINESS_FIELDS) {
    const value = values.get(field);
    const unfilled = value === undefined ? null : unfilledProblem(field, value);
    if (value === undefined) {
      problems.push(`Readiness is missing the "- ${field}:" line.`);
    } else if (unfilled !== null) {
      problems.push(unfilled);
    } else if (BARE_NEGATIVE.test(value) && field !== "Out of scope") {
      problems.push(
        `"${field}" says only "${value}". Add the reason after a colon, for example "N/A: no web change".`,
      );
    } else if (MISSING_REASON.test(value)) {
      problems.push(`"${field}" ends at a colon. Write the reason after it.`);
    } else {
      filled.set(field, value);
    }
  }

  const review = filled.get("Review");
  if (
    review !== undefined &&
    (admitsNotDone(review) ||
      !/final pass:\s*no material finding/iu.test(review))
  )
    problems.push(
      '"Review" must record the clean final pass of the forked reviewing-a-diff review as "Final pass: No material finding". Fix the findings and re-review, or keep the PR as a draft.',
    );

  const docs = filled.get("Docs");
  if (docs !== undefined) {
    if (!DOCS_VERDICTS.some((verdict) => hasReason(docs, verdict)))
      problems.push(
        `"Docs" must be the maintaining-architecture-docs verdict line, starting with one of: ${DOCS_VERDICTS.map((verdict) => `"${verdict}"`).join(", ")}, then the reason.`,
      );
    else if (
      hasReason(docs, "Documentation change needed:") &&
      !changedFiles.some((file) => file.startsWith("docs/architecture/"))
    )
      problems.push(
        '"Docs" says a documentation change is needed, but the diff changes nothing under docs/architecture/.',
      );
  }

  const visible = changedFiles.find(isUserVisible);
  const browser = filled.get("Browser evidence");
  if (visible !== undefined && browser !== undefined) {
    if (!hasReason(browser, "Not user-visible:")) {
      if (
        admitsNotDone(browser) ||
        !/\bphone\b/iu.test(browser) ||
        !/\bdesktop\b/iu.test(browser)
      )
        problems.push(
          `This PR changes user-visible web files (${visible}). "Browser evidence" must name the phone and desktop widths checked with testing-in-the-browser, or start with "Not user-visible:" and say why.`,
        );
      const visual = sectionText(body, "Visual evidence");
      if (visual === null || visual === "" || admitsNotDone(visual))
        problems.push(
          `This PR changes user-visible web files (${visible}). "## Visual evidence" must point at the screenshots uploaded with attaching-visual-evidence, not N/A.`,
        );
    }
  }
  return problems;
}

function changedFiles(base: string, head: string): string[] {
  const result = spawnSync(
    "git",
    ["diff", "--name-only", `${base}...${head}`],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (result.status !== 0)
    throw new Error(
      `Could not list the files changed between ${base} and ${head}.`,
    );
  return result.stdout.split("\n").filter((line) => line !== "");
}

/** Keeps a message on one workflow-command line (GitHub's escaping rules). */
function annotation(level: "error" | "warning", message: string): string {
  const escaped = message
    .replaceAll("%", "%25")
    .replaceAll("\r", "%0D")
    .replaceAll("\n", "%0A");
  return `::${level} title=PR readiness::${escaped}\n`;
}

type Options = {
  bodyFile?: string;
  base: string;
  head: string;
  draft: boolean;
  format: "text" | "github";
};

function parseOptions(argv: readonly string[]): Options {
  const options: Options = {
    base: "origin/main",
    head: "HEAD",
    draft: false,
    format: "text",
  };
  const args = argv.filter((arg) => arg !== "--");
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = [args[index], args[index + 1]];
    if (value === undefined || value.startsWith("--")) throw new Error(USAGE);
    if (flag === "--body-file") options.bodyFile = value;
    else if (flag === "--base") options.base = value;
    else if (flag === "--head") options.head = value;
    else if (flag === "--draft" && (value === "true" || value === "false"))
      options.draft = value === "true";
    else if (flag === "--format" && (value === "text" || value === "github"))
      options.format = value;
    else throw new Error(USAGE);
  }
  if (options.bodyFile === undefined) throw new Error(USAGE);
  return options;
}

function main(argv: readonly string[]): number {
  let options: Options;
  let body: string;
  try {
    options = parseOptions(argv);
    body = readFileSync(options.bodyFile ?? "", "utf8");
  } catch {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let problems: string[];
  try {
    problems = readinessProblems(
      body,
      changedFiles(options.base, options.head),
    );
  } catch (error) {
    problems = [error instanceof Error ? error.message : String(error)];
  }
  if (problems.length === 0) {
    process.stdout.write("PR readiness: every Readiness line holds.\n");
    return 0;
  }
  const level = options.draft ? "warning" : "error";
  for (const problem of problems)
    process.stdout.write(
      options.format === "github"
        ? annotation(level, problem)
        : `${level}: ${problem}\n`,
    );
  process.stdout.write(
    options.draft
      ? "PR readiness: draft pull request, so these are not enforced until it is marked ready for review.\n"
      : `PR readiness: ${problems.length} problem(s). Keep the PR as a draft until they are fixed (.agents/skills/opening-a-pull-request/SKILL.md).\n`,
  );
  return options.draft ? 0 : 1;
}

// tsx compiles this file to CommonJS, where `import.meta.main` is undefined.
const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
)
  process.exitCode = main(process.argv.slice(2));
