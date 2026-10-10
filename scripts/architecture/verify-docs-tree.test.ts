import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// docs/ holds architecture pages only. Plans, tickets, designs, runbooks,
// evidence and status reports have other homes (Linear, the pull request,
// .agents/skills), so a file that is not an architecture page fails here
// before it reaches review.
const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const docsRoot = path.join(repositoryRoot, "docs");
const architectureRoot = path.join(docsRoot, "architecture");

// Headings that mark the kinds of document the directory does not hold.
const nonArchitectureHeading =
  /^#{1,3}\s+(plan|implementation plan|status|acceptance criteria|open decisions|runbook|rollout|rollback plan|timeline|tracking|evidence|validation evidence|decision record|adr)\b/i;

async function markdownPages(): Promise<string[]> {
  const entries = await readdir(architectureRoot, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
}

describe("docs tree", () => {
  it("holds only the architecture directory", async () => {
    const entries = await readdir(docsRoot, { withFileTypes: true });
    assert.deepEqual(
      entries.map((entry) => entry.name).sort(),
      ["architecture"],
      "docs/ may contain only docs/architecture",
    );
    assert.ok((await stat(architectureRoot)).isDirectory());
  });

  it("holds only markdown pages, with no nested directories", async () => {
    const entries = await readdir(architectureRoot, { withFileTypes: true });
    for (const entry of entries) {
      assert.ok(
        entry.isFile(),
        `docs/architecture/${entry.name} must be a file`,
      );
      assert.ok(
        entry.name.endsWith(".md"),
        `docs/architecture/${entry.name} must be a markdown page`,
      );
    }
  });

  it("links every page from the README index", async () => {
    const readme = await readFile(
      path.join(architectureRoot, "README.md"),
      "utf8",
    );
    for (const page of await markdownPages()) {
      if (page === "README.md") {
        continue;
      }
      assert.ok(
        readme.includes(`](${page})`),
        `docs/architecture/README.md must link ${page}`,
      );
    }
  });

  it("contains no plan, status, runbook or evidence sections", async () => {
    for (const page of await markdownPages()) {
      const lines = (
        await readFile(path.join(architectureRoot, page), "utf8")
      ).split("\n");
      for (const [index, line] of lines.entries()) {
        assert.ok(
          !nonArchitectureHeading.test(line),
          `docs/architecture/${page}:${index + 1} has a non-architecture heading: ${line}`,
        );
      }
    }
  });
});
