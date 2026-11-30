import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function read(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
}
function scripts(path: string): Readonly<Record<string, string>> {
  return (
    JSON.parse(read(path)) as { readonly scripts: Record<string, string> }
  ).scripts;
}

test("the web build and type check get a heap that tsc fits in on the 7.75 GiB runner", () => {
  const web = scripts("apps/web/package.json");
  assert.match(web.build ?? "", /--max-old-space-size=6144" next build$/u);
  assert.match(
    web.typecheck ?? "",
    /--max-old-space-size=6144" tsc --noEmit$/u,
  );
});

test("the root type check never runs two workspace type checks at once", () => {
  assert.match(
    scripts("package.json").typecheck ?? "",
    /pnpm --recursive --workspace-concurrency=1 --if-present run typecheck$/u,
  );
});

test("both Database jobs allow 35 minutes", () => {
  const jobs = read(".github/workflows/database.yml").match(
    /^ {4}timeout-minutes: (\d+)$/gmu,
  );
  assert.deepEqual(jobs, [
    "    timeout-minutes: 35",
    "    timeout-minutes: 35",
  ]);
});
