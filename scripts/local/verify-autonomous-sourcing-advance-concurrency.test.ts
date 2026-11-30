import assert from "node:assert/strict";
import test from "node:test";
import {
  autonomousSourcingAdvanceConcurrencyRaces,
  parseAutonomousSourcingAdvanceConcurrencyArguments,
} from "./verify-autonomous-sourcing-advance-concurrency.js";

test("advance race proof requires the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseAutonomousSourcingAdvanceConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  for (const args of [
    [],
    ["--database-port=54322"],
    ["--confirm-disposable-local"],
    ["--database-port=54323", "--confirm-disposable-local"],
    ["--database-port=54322", "--database-port=54322"],
    ["--database-port=54322", "--confirm-disposable-local", "--extra"],
  ])
    assert.equal(
      parseAutonomousSourcingAdvanceConcurrencyArguments(args),
      false,
    );
});

test("the lane runs the advance races, the cap door races and the persona round races, the automatic start races and the next round races, each in both orders", () => {
  assert.deepEqual(
    [...autonomousSourcingAdvanceConcurrencyRaces],
    [
      "twoVisits",
      "visitAgainstRunNow",
      "visitAgainstSwitchOff",
      "visitAgainstSourcingRun",
      "visitAgainstResume",
      "capAgainstVisit",
      "capAgainstPaidCalls",
      "capAgainstMemberCommands",
      "capAgainstSuggestionSweep",
      "personaOpenAgainstPersonaOpen",
      "personaOpenAgainstSwitchOff",
      "personaOpenAgainstSourcingRun",
      "oldClaimAgainstPersonaClaim",
      "twoPersonaClaims",
      "enrolAgainstMemberStart",
      "enrolAgainstMove",
      "twoStartRecords",
      "pauseAgainstNextPersonaCycle",
      "pauseAgainstPerCompanyVisit",
      "extraRoundAgainstPersonaVisit",
      "targetAgainstPersonaVisit",
      "twoResumesOfOneKey",
    ],
  );
});
