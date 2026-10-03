import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { format, resolveConfig } from "prettier";

import {
  buildTable,
  decideNames,
  excludeTitles,
  firstNameGenderBuild,
  parseYearFile,
  poolCounts,
  renderDataModule,
  runBuildCommand,
  type NameCounts,
} from "./build-first-name-gender-data.js";

const encoder = new TextEncoder();
const outputPath = fileURLToPath(
  new URL(
    "../../packages/domain/src/first-name-gender-data.ts",
    import.meta.url,
  ),
);

function counts(female: number, male: number): NameCounts {
  return { female, male };
}

function decide(female: number, male: number, floor = 100) {
  return decideNames(new Map([["pat", counts(female, male)]]), floor);
}

test("parseYearFile accepts LF and CRLF line endings and a trailing blank line", () => {
  const lf = parseYearFile("Mary,F,100\nJames,M,200\n", 1950);
  const crlf = parseYearFile("Mary,F,100\r\nJames,M,200\r\n\r\n", 1950);
  assert.deepEqual(lf, [
    { name: "Mary", sex: "F", count: 100 },
    { name: "James", sex: "M", count: 200 },
  ]);
  assert.deepEqual(crlf, lf);
});

for (const [label, line] of [
  ["a bad sex", "Mary,X,100"],
  ["a non-numeric count", "Mary,F,many"],
  ["a hyphenated name", "Mary-Jane,F,100"],
  ["a one-letter name", "M,F,100"],
  ["a sixteen-letter name", "Abcdefghijklmnop,F,100"],
  ["a missing field", "Mary,F"],
] as const) {
  test(`parseYearFile rejects ${label} naming the file and line without echoing it`, () => {
    assert.throws(
      () => parseYearFile(`Anna,F,10\n${line}\n`, 1962),
      (error: unknown) =>
        error instanceof Error &&
        error.message === "yob1962.txt line 2 is not Name,Sex,Count" &&
        !error.message.includes(line),
    );
  });
}

test("poolCounts sums across years and merges casing", () => {
  const pooled = poolCounts([
    parseYearFile("Mary,F,60\nMary,M,5\n", 1940),
    parseYearFile("MARY,F,40\nmary,M,1\n", 1941),
  ]);
  assert.deepEqual([...pooled], [["mary", { female: 100, male: 6 }]]);
});

test("decideNames applies the nine-in-ten share exactly", () => {
  assert.deepEqual(decide(90, 10).female, ["pat"]);
  assert.deepEqual(decide(89, 11), { female: [], male: [] });
  assert.deepEqual(decide(10, 90).male, ["pat"]);
  assert.deepEqual(decide(11, 89), { female: [], male: [] });
});

test("decideNames applies the occurrence floor", () => {
  assert.deepEqual(decide(99, 0), { female: [], male: [] });
  assert.deepEqual(decide(100, 0).female, ["pat"]);
});

test("decideNames stays exact at scale", () => {
  assert.deepEqual(decide(900_001, 100_000).female, ["pat"]);
  assert.deepEqual(decide(899_999, 100_001), { female: [], male: [] });
});

function syntheticReader(
  overrides: Readonly<Record<number, string>> = {},
): (year: number) => Uint8Array {
  return (year) =>
    encoder.encode(
      overrides[year] ??
        `Zed,M,50\nAnna,F,60\nMary,F,70\nBlair,F,40\nBlair,M,30\nJames,M,80\nAmy,F,3\n`,
    );
}

test("buildTable names the year it could not read", () => {
  const reader = syntheticReader();
  assert.throws(
    () =>
      buildTable((year) => {
        if (year === 1977) {
          throw new Error("secret detail");
        }
        return reader(year);
      }),
    (error: unknown) =>
      error instanceof Error &&
      error.message === "yob1977.txt could not be read",
  );
});

test("buildTable lists names in ascending code-unit order and pools every year", () => {
  const table = buildTable(syntheticReader());
  const years =
    firstNameGenderBuild.lastYear - firstNameGenderBuild.firstYear + 1;
  assert.equal(years, 71);
  // Anna: 71 * 60 = 4260; Amy: 71 * 3 = 213; Blair: 2840 F against 2130 M.
  assert.deepEqual(table.female, ["amy", "anna", "mary"]);
  assert.deepEqual(table.male, ["james", "zed"]);
  assert.deepEqual(table.pooled.get("blair"), { female: 2840, male: 2130 });
});

test("buildTable gives the same lists for shuffled lines and a different hash only for different bytes", () => {
  const base = buildTable(syntheticReader());
  const shuffled = buildTable(
    syntheticReader({
      1980: `Amy,F,3\nJames,M,80\nBlair,M,30\nBlair,F,40\nMary,F,70\nAnna,F,60\nZed,M,50\n`,
    }),
  );
  assert.deepEqual(shuffled.female, base.female);
  assert.deepEqual(shuffled.male, base.male);
  assert.notEqual(shuffled.inputSha256, base.inputSha256);
  assert.equal(buildTable(syntheticReader()).inputSha256, base.inputSha256);
});

test("buildTable computes inputSha256 from the per-year file hashes", () => {
  const reader = syntheticReader();
  const lines: string[] = [];
  for (let year = 1940; year <= 2010; year += 1) {
    lines.push(
      `yob${String(year)}.txt:${createHash("sha256").update(reader(year)).digest("hex")}`,
    );
  }
  assert.equal(
    buildTable(reader).inputSha256,
    createHash("sha256").update(lines.join("\n")).digest("hex"),
  );
});

test("buildTable rejects a year file that is not UTF-8", () => {
  assert.throws(
    () =>
      buildTable((year) =>
        year === 1990
          ? new Uint8Array([0xff, 0xfe, 0xfd])
          : syntheticReader()(year),
      ),
    /yob1990\.txt is not valid UTF-8/,
  );
});

async function isPrettierClean(text: string): Promise<boolean> {
  const config = (await resolveConfig(outputPath)) ?? {};
  return (await format(text, { ...config, filepath: outputPath })) === text;
}

test("renderDataModule writes a generated module that Prettier leaves alone", async () => {
  const text = await renderDataModule({
    female: ["amy", "anna"],
    male: ["james"],
    archiveSha256: "a".repeat(64),
    inputSha256: "b".repeat(64),
  });
  assert.equal(text.split("\n")[0], "// GENERATED FILE. Do not edit by hand.");
  assert.ok(text.includes(firstNameGenderBuild.sourceUrl));
  assert.ok(text.includes("17 U.S.C. § 105"));
  assert.ok(
    text.includes("https://creativecommons.org/publicdomain/zero/1.0/"),
  );
  assert.ok(text.includes(firstNameGenderBuild.marker + " amy anna"));
  assert.ok(text.includes(`"${firstNameGenderBuild.marker} james"`));
  assert.ok(text.includes("femaleCount: 2"));
  assert.ok(text.includes("maleCount: 1"));
  assert.equal(await isPrettierClean(text), true);
  assert.equal(
    await renderDataModule({
      female: ["amy", "anna"],
      male: ["james"],
      archiveSha256: "a".repeat(64),
      inputSha256: "b".repeat(64),
    }),
    text,
  );
});

test("renderDataModule writes the empty state with null hashes and zero counts", async () => {
  const text = await renderDataModule({
    female: [],
    male: [],
    archiveSha256: null,
    inputSha256: null,
  });
  assert.equal(
    text.split("\n")[0],
    "// NOT GENERATED. This table is empty until the SSA archive is supplied.",
  );
  assert.ok(text.includes(firstNameGenderBuild.sourceUrl));
  assert.ok(text.includes("17 U.S.C. § 105"));
  assert.ok(text.includes("archiveSha256: null"));
  assert.ok(text.includes("inputSha256: null"));
  assert.ok(text.includes("femaleCount: 0"));
  assert.ok(text.includes("maleCount: 0"));
  assert.ok(text.includes(`female: "${firstNameGenderBuild.marker}"`));
  assert.ok(text.includes(`male: "${firstNameGenderBuild.marker}"`));
  assert.equal(await isPrettierClean(text), true);
});

function captureIo() {
  const log: string[] = [];
  const error: string[] = [];
  const written: string[] = [];
  return {
    log,
    error,
    written,
    io: {
      log: (line: string) => log.push(line),
      error: (line: string) => error.push(line),
      writeModule: (text: string) => written.push(text),
    },
  };
}

test("no arguments fail with the usage line and exit code 2", async () => {
  const run = captureIo();
  assert.equal(await runBuildCommand([], run.io), 2);
  assert.match(run.error[0]!, /^Usage: /);
  assert.deepEqual(run.written, []);
});

test("both modes together fail with the usage line and exit code 2", async () => {
  const run = captureIo();
  assert.equal(
    await runBuildCommand(["--empty", "--archive", "names.zip"], run.io),
    2,
  );
  assert.match(run.error[0]!, /^Usage: /);
  assert.deepEqual(run.written, []);
});

test("an archive path that does not exist fails with exit code 1", async () => {
  const run = captureIo();
  assert.equal(
    await runBuildCommand(
      ["--archive", "/nonexistent/provena/names.zip"],
      run.io,
    ),
    1,
  );
  assert.deepEqual(run.error, ["The archive was not found."]);
  assert.deepEqual(run.written, []);
});

test("--empty hands the empty module to the writer", async () => {
  const run = captureIo();
  assert.equal(await runBuildCommand(["--empty"], run.io), 0);
  assert.equal(run.written.length, 1);
  assert.ok(run.written[0]!.startsWith("// NOT GENERATED."));
});

test("excludeTitles drops a decided title from both sets and reports it sorted", () => {
  const result = excludeTitles(
    { female: ["amy", "frau", "mary"], male: ["james", "sheikh"] },
    ["sheikh", "frau", "dr"],
  );
  assert.deepEqual(result.female, ["amy", "mary"]);
  assert.deepEqual(result.male, ["james"]);
  assert.deepEqual(result.excludedTitles, ["frau", "sheikh"]);
});

test("excludeTitles leaves non-title names alone and reports nothing", () => {
  const result = excludeTitles({ female: ["amy"], male: ["james"] }, ["dr"]);
  assert.deepEqual(result, {
    female: ["amy"],
    male: ["james"],
    excludedTitles: [],
  });
});

test("buildTable excludes a title that clears the threshold", () => {
  const table = buildTable(
    syntheticReader({
      1950: "Sheikh,M,5000\nZed,M,50\nMary,F,70\n",
    }),
  );
  assert.ok(!table.male.includes("sheikh"));
  assert.deepEqual(table.excludedTitles, ["sheikh"]);
  assert.ok(table.male.includes("james"));
});

test("a decided title never reaches the rendered module", async () => {
  const table = buildTable(syntheticReader({ 1950: "Sheikh,M,5000\n" }));
  const again = buildTable(syntheticReader({ 1950: "Sheikh,M,5000\n" }));
  assert.deepEqual(again.male, table.male);
  assert.ok(!table.female.includes("sheikh"));
});
