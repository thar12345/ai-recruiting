import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// Skills have one body each, under .agents/skills, which Codex and Cursor read.
// Claude Code reads .claude/skills instead, so each skill keeps a stub there
// (or under apps/web/.claude/skills for web-only skills) that carries the same
// name and description plus the Claude-only frontmatter and points at the body.
// This test keeps the two from drifting apart.
const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const canonicalRoot = path.join(repositoryRoot, ".agents", "skills");
const stubRoots = [
  path.join(repositoryRoot, ".claude", "skills"),
  path.join(repositoryRoot, "apps", "web", ".claude", "skills"),
];
const portableKeys = new Set(["name", "description"]);
const claudeOnlyKeys = new Set([
  "paths",
  "user-invocable",
  "disable-model-invocation",
  "argument-hint",
  "allowed-tools",
  "context",
  "agent",
]);

type Frontmatter = { keys: Map<string, string>; body: string };

function parse(text: string, file: string): Frontmatter {
  assert.ok(text.startsWith("---\n"), `${file} must start with frontmatter`);
  const end = text.indexOf("\n---\n", 4);
  assert.ok(end > 0, `${file} frontmatter has no closing fence`);
  const keys = new Map<string, string>();
  for (const line of text.slice(4, end).split("\n")) {
    const match = /^([a-z][a-z-]*):\s*(.*)$/.exec(line);
    if (match) {
      keys.set(match[1]!, match[2]!);
    }
  }
  return { keys, body: text.slice(end + 5) };
}

async function exists(file: string): Promise<boolean> {
  return stat(file).then(
    () => true,
    () => false,
  );
}

async function skillNames(): Promise<string[]> {
  const entries = await readdir(canonicalRoot, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

async function stubFor(name: string): Promise<string> {
  const candidates = [];
  for (const stubRoot of stubRoots) {
    const file = path.join(stubRoot, name, "SKILL.md");
    if (await exists(file)) {
      candidates.push(file);
    }
  }
  assert.equal(
    candidates.length,
    1,
    `${name} must have exactly one Claude stub, found ${candidates.length}`,
  );
  return candidates[0]!;
}

describe("skills tree", () => {
  it("keeps every canonical skill portable", async () => {
    for (const name of await skillNames()) {
      const file = path.join(canonicalRoot, name, "SKILL.md");
      const { keys, body } = parse(await readFile(file, "utf8"), file);
      assert.equal(
        keys.get("name"),
        name,
        `${file} name must match its directory`,
      );
      for (const key of keys.keys()) {
        assert.ok(
          portableKeys.has(key),
          `${file} carries non-portable key ${key}`,
        );
      }
      assert.ok(
        keys.get("description")?.startsWith('"'),
        `${file} description must be quoted so every YAML parser accepts it`,
      );
      assert.ok(
        !body.includes("$ARGUMENTS") && !body.includes("!`"),
        `${file} body carries Claude-only syntax`,
      );
    }
  });

  it("keeps every Claude stub in step with its canonical skill", async () => {
    for (const name of await skillNames()) {
      const canonicalFile = path.join(canonicalRoot, name, "SKILL.md");
      const canonical = parse(
        await readFile(canonicalFile, "utf8"),
        canonicalFile,
      );
      const stubFile = await stubFor(name);
      const stub = parse(await readFile(stubFile, "utf8"), stubFile);
      assert.equal(stub.keys.get("name"), name, `${stubFile} name`);
      assert.equal(
        stub.keys.get("description"),
        canonical.keys.get("description"),
        `${stubFile} description differs from the canonical skill`,
      );
      for (const key of stub.keys.keys()) {
        assert.ok(
          portableKeys.has(key) || claudeOnlyKeys.has(key),
          `${stubFile} carries unknown key ${key}`,
        );
      }
      assert.ok(
        stub.body.includes(`\`.agents/skills/${name}/SKILL.md\``),
        `${stubFile} must point at the canonical skill`,
      );
      assert.ok(
        !/^#{1,6}\s/m.test(stub.body),
        `${stubFile} must hold no sections; the body lives in .agents/skills`,
      );
    }
  });

  it("mirrors user-only invocation for Codex", async () => {
    for (const name of await skillNames()) {
      const stub = parse(await readFile(await stubFor(name), "utf8"), name);
      const policyFile = path.join(
        canonicalRoot,
        name,
        "agents",
        "openai.yaml",
      );
      const userOnly = stub.keys.get("disable-model-invocation") === "true";
      assert.equal(
        await exists(policyFile),
        userOnly,
        `${name}: agents/openai.yaml must exist exactly when the stub sets disable-model-invocation`,
      );
      if (userOnly) {
        assert.ok(
          (await readFile(policyFile, "utf8")).includes(
            "allow_implicit_invocation: false",
          ),
          `${policyFile} must turn implicit invocation off`,
        );
      }
    }
  });

  it("has no stub without a canonical skill", async () => {
    const names = new Set(await skillNames());
    for (const stubRoot of stubRoots) {
      const entries = await readdir(stubRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          assert.ok(
            names.has(entry.name),
            `${stubRoot}/${entry.name} has no canonical skill`,
          );
        }
      }
    }
  });
});
