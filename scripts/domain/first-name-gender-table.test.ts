import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { firstNameGenderData } from "../../packages/domain/src/first-name-gender-data.js";
import { firstNameGenderBuild } from "./build-first-name-gender-data.js";

const dataPath = fileURLToPath(
  new URL(
    "../../packages/domain/src/first-name-gender-data.ts",
    import.meta.url,
  ),
);

function names(packed: string): string[] {
  const [first, ...rest] = packed.split(" ");
  assert.equal(first, firstNameGenderData.marker);
  return rest;
}

test("the committed table is the generated one, not the empty placeholder", () => {
  assert.equal(
    readFileSync(dataPath, "utf8").split("\n")[0],
    "// GENERATED FILE. Do not edit by hand.",
  );
});

test("the table records the hashes of the archive and the year files it came from", () => {
  assert.match(
    firstNameGenderData.source.archiveSha256 ?? "",
    /^[0-9a-f]{64}$/,
  );
  assert.match(firstNameGenderData.source.inputSha256 ?? "", /^[0-9a-f]{64}$/);
});

test("the recorded counts equal the list lengths and are not trivially small", () => {
  const female = names(firstNameGenderData.female);
  const male = names(firstNameGenderData.male);
  assert.ok(firstNameGenderData.source.femaleCount >= 1000);
  assert.ok(firstNameGenderData.source.maleCount >= 1000);
  assert.equal(firstNameGenderData.source.femaleCount, female.length);
  assert.equal(firstNameGenderData.source.maleCount, male.length);
});

test("both lists hold only lowercase names in strictly ascending order", () => {
  for (const list of [firstNameGenderData.female, firstNameGenderData.male]) {
    const entries = names(list);
    let previous = "";
    for (const name of entries) {
      assert.match(name, /^[a-z]{2,15}$/);
      assert.ok(previous < name, "names are strictly ascending by code unit");
      previous = name;
    }
  }
});

test("no name is in both lists", () => {
  const female = new Set(names(firstNameGenderData.female));
  assert.deepEqual(
    names(firstNameGenderData.male).filter((name) => female.has(name)),
    [],
  );
});

test("the recorded source matches the script's constants", () => {
  const { source, marker } = firstNameGenderData;
  assert.equal(marker, firstNameGenderBuild.marker);
  assert.equal(source.firstYear, firstNameGenderBuild.firstYear);
  assert.equal(source.lastYear, firstNameGenderBuild.lastYear);
  assert.equal(
    source.minimumOccurrences,
    firstNameGenderBuild.minimumOccurrences,
  );
  assert.equal(source.url, firstNameGenderBuild.sourceUrl);
});
