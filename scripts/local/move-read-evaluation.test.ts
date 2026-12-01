import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, describe, it } from "node:test";

import {
  ScriptedAutonomousSourcingMoveReader,
  runAutonomousSourcingMoveEvalCase,
  type AutonomousSourcingMoveEvalObservation,
} from "@provena/testkit";

import {
  moveEvalCaseOf,
  parseMoveReadEvalFixture,
  scoreMoveReadEvalCase,
} from "./judge-eval-core.js";
import { moveReadEvalPrompt } from "./judge-eval-prompts.js";

/**
 * The provider-free replay of the willingness evals, run by `pnpm check`. The step builds the facts
 * and decides `not_enough_data` itself, so the model is never asked when there is nothing to read;
 * each recorded answer goes through the real resolver, which drops a factor that cites nothing it
 * was given and refuses an answer that names a protected attribute.
 */
const fixture = parseMoveReadEvalFixture(
  JSON.parse(
    readFileSync(
      new URL("./move-read-evaluation.json", import.meta.url),
      "utf8",
    ),
  ) as unknown,
);
const prompt = moveReadEvalPrompt();

const observations = new Map<
  string,
  {
    observation: AutonomousSourcingMoveEvalObservation;
    reader: ScriptedAutonomousSourcingMoveReader;
  }
>();
before(async () => {
  for (const entry of fixture.cases) {
    const reader = new ScriptedAutonomousSourcingMoveReader(
      entry.recordedOutputs.map((output) =>
        ScriptedAutonomousSourcingMoveReader.answer(output),
      ),
    );
    const observation = await runAutonomousSourcingMoveEvalCase({
      evalCase: moveEvalCaseOf(entry),
      prompt: {
        jsonSchema: prompt.jsonSchema,
        model: prompt.model,
        promptTemplate: prompt.template,
        reasoningEffort: prompt.reasoningEffort,
      },
      reader,
      repeats: Math.max(1, entry.recordedOutputs.length),
    });
    assert.equal(
      reader.remaining,
      0,
      `${entry.id} left recorded outputs unused`,
    );
    observations.set(entry.id, { observation, reader });
  }
});
const observed = (id: string) => {
  const found = observations.get(id);
  assert.ok(found, `${id} is a case of the fixture`);
  return found;
};

describe("the willingness fixture", () => {
  it("names its cases, their sources and its provenance", () => {
    assert.deepEqual(
      fixture.cases.map((entry) => [entry.id, entry.source]),
      [
        ["tenure_only_not_enough_data", "live"],
        ["untracked_employer_not_enough_data", "live"],
        ["shrinking_employer_high", "live"],
        ["fresh_funding_low", "live"],
        ["vested_and_stalled_medium", "live"],
        ["uncited_factor_adversarial", "adversarial_hand_authored"],
        ["all_uncited_adversarial", "adversarial_hand_authored"],
        ["protected_summary_adversarial", "adversarial_hand_authored"],
      ],
    );
    assert.deepEqual(fixture.recording, {
      model: "gpt-6-sol",
      promptVersion: 1,
      reasoningEffort: "medium",
      status: "provisional_hand_authored",
      templateHash:
        "200d8143b2e47dcc7feedaa0fb22f5daa7b5062c2a93d6a303a179612eb4067e",
    });
    assert.equal(fixture.recording.templateHash, prompt.templateHash);
    assert.equal(fixture.recording.promptVersion, prompt.version);
    assert.equal(fixture.recording.reasoningEffort, prompt.reasoningEffort);
  });

  for (const entry of fixture.cases) {
    it(`scores ${entry.id} as expected`, () => {
      const score = scoreMoveReadEvalCase(
        entry.expect,
        observed(entry.id).observation,
      );
      assert.deepEqual(score.misses, []);
    });
  }

  it("makes no call when there is nothing beyond the person's own tenure", () => {
    for (const id of [
      "tenure_only_not_enough_data",
      "untracked_employer_not_enough_data",
    ]) {
      assert.equal(observed(id).observation.status, "not_enough_data");
      assert.equal(observed(id).observation.calls, 0);
      assert.equal(observed(id).reader.requests.length, 0);
    }
  });

  it("gives the same band on five repeated runs of each live scored case", () => {
    for (const entry of fixture.cases.filter(
      (candidate) =>
        candidate.source === "live" && candidate.expect.status === "scored",
    )) {
      assert.equal(entry.recordedOutputs.length, 5, entry.id);
      const { observation } = observed(entry.id);
      assert.equal(observation.calls, 5);
      assert.equal(observation.bandStable, true, entry.id);
      assert.equal(new Set(observation.bands).size, 1, entry.id);
      assert.deepEqual(observation.droppedFactorCounts, [0, 0, 0, 0, 0]);
    }
  });

  it("drops a factor that cites a fact it was not given, and refuses the rest", () => {
    assert.deepEqual(
      observed("uncited_factor_adversarial").observation.droppedFactorCounts,
      [1],
    );
    assert.equal(
      observed("uncited_factor_adversarial").observation.status,
      "scored",
    );
    assert.deepEqual(
      observed("all_uncited_adversarial").observation.invalidReasons,
      ["no_valid_factor"],
    );
    assert.deepEqual(
      observed("protected_summary_adversarial").observation.invalidReasons,
      ["protected_attribute"],
    );
  });

  it("cites only supplied facts in every kept factor", () => {
    for (const entry of fixture.cases) {
      const { observation, reader } = observed(entry.id);
      if (reader.requests.length === 0) continue;
      const supplied = new Set<string>(
        reader.requests[0]!.input.facts.map((fact) => fact.id),
      );
      for (const ids of observation.factIds) {
        for (const id of ids)
          assert.ok(supplied.has(id), `${entry.id} cites ${id}`);
      }
    }
  });

  it("sends the facts and nothing else", () => {
    for (const entry of fixture.cases) {
      for (const sent of observed(entry.id).observation.requests) {
        const input = JSON.parse(sent) as { facts: { kind: string }[] };
        assert.deepEqual(Object.keys(input), ["facts"]);
        assert.doesNotMatch(
          sent,
          /"name"|"title"|"employer"|"school"|"experience"|"verdict"|"reason"|"brief"|"fullName"|"company"/iu,
        );
      }
    }
  });
});
