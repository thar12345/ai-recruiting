import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  fitJudgeEvalPrompt,
  moveReadEvalPrompt,
  reviewedJudgeEvalPrompt,
  sha256Hex,
} from "./judge-eval-prompts.js";

const fitMigration = "20261130022912_autonomous_sourcing_fit_judge.sql";

function source(file: string): string {
  return readFileSync(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  );
}

describe("the judge eval prompts", () => {
  it("read the reviewed fit judge prompt out of its seeding migration", () => {
    const prompt = fitJudgeEvalPrompt();
    assert.equal(prompt.id, "ad000000-0000-4000-8000-000000000001");
    assert.equal(prompt.model, "gpt-6-sol");
    assert.equal(prompt.reasoningEffort, "high");
    assert.equal(prompt.version, 1);
    assert.equal(sha256Hex(prompt.template), prompt.templateHash);
    assert.equal(typeof prompt.jsonSchema, "object");
  });

  it("read the reviewed willingness prompt out of its seeding migration", () => {
    const prompt = moveReadEvalPrompt();
    assert.equal(prompt.id, "ae000000-0000-4000-8000-000000000001");
    assert.equal(prompt.reasoningEffort, "medium");
    assert.equal(sha256Hex(prompt.template), prompt.templateHash);
  });

  it("refuse a template that is not the reviewed pin, naming both hashes", () => {
    assert.throws(
      () =>
        reviewedJudgeEvalPrompt("fit", (file) =>
          source(file).replace("$prompt$", "$prompt$An edited line. "),
        ),
      /is not the reviewed pin/u,
    );
  });

  it("refuse a migration that no longer embeds the prompt, the schema and the effort", () => {
    assert.throws(
      () => reviewedJudgeEvalPrompt("fit", () => "select 1;"),
      /no longer embeds/u,
    );
    assert.throws(
      () =>
        reviewedJudgeEvalPrompt("move", (file) =>
          source(file).replaceAll("$schema$", "$other$"),
        ),
      /no longer embeds/u,
    );
    assert.ok(source(fitMigration).includes("$prompt$"));
  });
});
