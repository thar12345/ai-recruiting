import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { statSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { format, resolveConfig } from "prettier";

import { firstNameGenderTitles } from "../../packages/domain/src/first-name-gender.js";

/**
 * Builds `packages/domain/src/first-name-gender-data.ts` from the U.S. Social
 * Security Administration national baby-name archive that the owner places by
 * hand. Nothing here touches the network: the archive is read from a path
 * argument and each year file is extracted with the system `unzip`.
 *
 *   pnpm exec tsx scripts/domain/build-first-name-gender-data.ts --empty
 *   pnpm exec tsx scripts/domain/build-first-name-gender-data.ts --archive <path to names.zip>
 */
export const firstNameGenderBuild = Object.freeze({
  firstYear: 1940,
  lastYear: 2010,
  minimumOccurrences: 100,
  comparisonFloors: [500, 1000],
  marker: "provena:first-name-gender-data:v1",
  sourceUrl: "https://www.ssa.gov/oact/babynames/names.zip",
});

export type NameCounts = Readonly<{ female: number; male: number }>;

type YearRecord = Readonly<{ name: string; sex: "F" | "M"; count: number }>;

const usage =
  "Usage: build-first-name-gender-data.ts --empty | --archive <path to names.zip>";
const recordPattern = /^([A-Za-z]{2,15}),(F|M),(\d{1,7})$/;

const outputUrl = new URL(
  "../../packages/domain/src/first-name-gender-data.ts",
  import.meta.url,
);

function yearFileName(year: number): string {
  return `yob${String(year)}.txt`;
}

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Throws on any non-empty line that is not `Name,Sex,Count`. The message
 * names the file and line number and never echoes the line. */
export function parseYearFile(
  text: string,
  year: number,
): readonly YearRecord[] {
  const records: YearRecord[] = [];
  const lines = text.split("\n");
  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") {
      continue;
    }
    const match = recordPattern.exec(line);
    if (match === null) {
      throw new Error(
        `${yearFileName(year)} line ${String(index + 1)} is not Name,Sex,Count`,
      );
    }
    records.push(
      Object.freeze({
        name: match[1]!,
        sex: match[2] as "F" | "M",
        count: Number(match[3]),
      }),
    );
  }
  return Object.freeze(records);
}

export function poolCounts(
  years: readonly ReturnType<typeof parseYearFile>[],
): ReadonlyMap<string, NameCounts> {
  const pooled = new Map<string, { female: number; male: number }>();
  for (const records of years) {
    for (const record of records) {
      const key = record.name.toLowerCase();
      const entry = pooled.get(key) ?? { female: 0, male: 0 };
      if (record.sex === "F") {
        entry.female += record.count;
      } else {
        entry.male += record.count;
      }
      pooled.set(key, entry);
    }
  }
  return pooled;
}

/** Exact integer arithmetic: a name is female when at least 9 in 10 of its
 * recorded births are female, male likewise, and omitted otherwise. */
export function decideNames(
  pooled: ReadonlyMap<string, NameCounts>,
  minimumOccurrences: number,
): Readonly<{ female: readonly string[]; male: readonly string[] }> {
  const female: string[] = [];
  const male: string[] = [];
  for (const [name, counts] of pooled) {
    const total = counts.female + counts.male;
    if (total < minimumOccurrences) {
      continue;
    }
    if (counts.female * 10 >= 9 * total) {
      female.push(name);
    } else if (counts.male * 10 >= 9 * total) {
      male.push(name);
    }
  }
  return Object.freeze({
    female: Object.freeze(female.sort(compareCodeUnits)),
    male: Object.freeze(male.sort(compareCodeUnits)),
  });
}

/** A decided name that is also a title ("sheikh") is dropped from both sets:
 * the inference skips titles, and such a word is not a reliable given name.
 * The dropped names are returned sorted so the build can report them. */
export function excludeTitles(
  decided: Readonly<{ female: readonly string[]; male: readonly string[] }>,
  titles: readonly string[] = firstNameGenderTitles,
): Readonly<{
  female: readonly string[];
  male: readonly string[];
  excludedTitles: readonly string[];
}> {
  const titleSet = new Set(titles);
  const excluded = new Set<string>();
  const keep = (names: readonly string[]) =>
    Object.freeze(
      names.filter((name) => {
        if (titleSet.has(name)) {
          excluded.add(name);
          return false;
        }
        return true;
      }),
    );
  const female = keep(decided.female);
  const male = keep(decided.male);
  return Object.freeze({
    female,
    male,
    excludedTitles: Object.freeze([...excluded].sort(compareCodeUnits)),
  });
}

/** `readYear` returns one year file's bytes; throws if the file is missing. */
export function buildTable(readYear: (year: number) => Uint8Array): Readonly<{
  female: readonly string[];
  male: readonly string[];
  excludedTitles: readonly string[];
  inputSha256: string;
  pooled: ReadonlyMap<string, NameCounts>;
}> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parsedYears: ReturnType<typeof parseYearFile>[] = [];
  const hashLines: string[] = [];
  for (
    let year = firstNameGenderBuild.firstYear;
    year <= firstNameGenderBuild.lastYear;
    year += 1
  ) {
    let bytes: Uint8Array;
    try {
      bytes = readYear(year);
    } catch {
      throw new Error(`${yearFileName(year)} could not be read`);
    }
    let text: string;
    try {
      text = decoder.decode(bytes);
    } catch {
      throw new Error(`${yearFileName(year)} is not valid UTF-8`);
    }
    parsedYears.push(parseYearFile(text, year));
    hashLines.push(`${yearFileName(year)}:${sha256(bytes)}`);
  }
  const pooled = poolCounts(parsedYears);
  const decided = excludeTitles(
    decideNames(pooled, firstNameGenderBuild.minimumOccurrences),
  );
  return Object.freeze({
    excludedTitles: decided.excludedTitles,
    female: decided.female,
    male: decided.male,
    inputSha256: sha256(hashLines.join("\n")),
    pooled,
  });
}

function packedString(names: readonly string[]): string {
  return [firstNameGenderBuild.marker, ...names].join(" ");
}

export async function renderDataModule(
  input: Readonly<{
    female: readonly string[];
    male: readonly string[];
    archiveSha256: string | null;
    inputSha256: string | null;
  }>,
): Promise<string> {
  const generated = input.archiveSha256 !== null;
  const firstLine = generated
    ? "// GENERATED FILE. Do not edit by hand."
    : "// NOT GENERATED. This table is empty until the SSA archive is supplied.";
  const hash = (value: string | null) =>
    value === null ? "null" : JSON.stringify(value);
  const source = `${firstLine}
// Regenerate: pnpm exec tsx scripts/domain/build-first-name-gender-data.ts --archive <path to names.zip>
// Source: U.S. Social Security Administration, "Baby Names from Social Security
//   Card Applications - National Data", ${firstNameGenderBuild.sourceUrl},
//   files ${yearFileName(firstNameGenderBuild.firstYear)} to ${yearFileName(firstNameGenderBuild.lastYear)}.
// Licence: public domain. A work of the U.S. federal government (17 U.S.C. § 105);
//   catalogued on data.gov under CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/).
// Method: counts pooled across the years above; a name is listed when it has at
//   least ${String(firstNameGenderBuild.minimumOccurrences)} recorded births and at least 9 in 10 of them are one sex.
//   A name that is also an entry of firstNameGenderTitles (for example "sheikh")
//   is left out, because the inference skips titles.
// Limits: US births only. Coverage of names from other countries is weak, and the
//   recorded value is sex on a card application, not a person's gender.
// Plain literals on purpose: a bundler can prove them side-effect free and drop
// the table from any bundle that does not use it.
export const firstNameGenderData = {
  marker: ${JSON.stringify(firstNameGenderBuild.marker)},
  source: {
    url: ${JSON.stringify(firstNameGenderBuild.sourceUrl)},
    firstYear: ${String(firstNameGenderBuild.firstYear)},
    lastYear: ${String(firstNameGenderBuild.lastYear)},
    minimumOccurrences: ${String(firstNameGenderBuild.minimumOccurrences)},
    decisionShare: "9/10",
    archiveSha256: ${hash(input.archiveSha256)} as string | null,
    inputSha256: ${hash(input.inputSha256)} as string | null,
    femaleCount: ${String(input.female.length)},
    maleCount: ${String(input.male.length)},
  },
  female: ${JSON.stringify(packedString(input.female))},
  male: ${JSON.stringify(packedString(input.male))},
};
`;
  const filepath = fileURLToPath(outputUrl);
  const config = (await resolveConfig(filepath)) ?? {};
  return format(source, { ...config, filepath });
}

type Command =
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "archive"; archivePath: string }>
  | Readonly<{ kind: "usage" }>;

function parseArguments(argv: readonly string[]): Command {
  if (argv.length === 1 && argv[0] === "--empty") {
    return { kind: "empty" };
  }
  if (argv.length === 2 && argv[0] === "--archive" && argv[1] !== undefined) {
    return { kind: "archive", archivePath: argv[1] };
  }
  return { kind: "usage" };
}

export type BuildCommandIo = Readonly<{
  log: (line: string) => void;
  error: (line: string) => void;
  writeModule: (text: string) => void;
}>;

function readYearFromArchive(archivePath: string, year: number): Uint8Array {
  const result = spawnSync("unzip", ["-p", archivePath, yearFileName(year)], {
    maxBuffer: 16 * 1024 * 1024,
  });
  const output = result.stdout as Buffer | null;
  if (result.status !== 0 || output === null || output.length === 0) {
    throw new Error(`${yearFileName(year)} is missing from the archive`);
  }
  return new Uint8Array(output);
}

function packedLength(names: readonly string[]): number {
  return names.reduce(
    (total, name) => total + 1 + name.length,
    firstNameGenderBuild.marker.length,
  );
}

export async function runBuildCommand(
  argv: readonly string[],
  io: BuildCommandIo,
): Promise<number> {
  const command = parseArguments(argv);
  if (command.kind === "usage") {
    io.error(usage);
    return 2;
  }
  if (command.kind === "empty") {
    io.writeModule(
      await renderDataModule({
        female: [],
        male: [],
        archiveSha256: null,
        inputSha256: null,
      }),
    );
    return 0;
  }

  const archivePath = resolve(command.archivePath);
  if (statSync(archivePath, { throwIfNoEntry: false })?.isFile() !== true) {
    io.error("The archive was not found.");
    return 1;
  }
  let table: ReturnType<typeof buildTable>;
  try {
    table = buildTable((year) => readYearFromArchive(archivePath, year));
  } catch (error) {
    io.error(error instanceof Error ? error.message : "The build failed.");
    return 1;
  }
  const archiveSha256 = sha256(readFileSync(archivePath));
  const text = await renderDataModule({
    female: table.female,
    male: table.male,
    archiveSha256,
    inputSha256: table.inputSha256,
  });
  io.writeModule(text);
  const comparison = firstNameGenderBuild.comparisonFloors.map((floor) => {
    const decided = excludeTitles(decideNames(table.pooled, floor));
    return {
      floor,
      femaleNames: decided.female.length,
      maleNames: decided.male.length,
      stringBytes: packedLength(decided.female) + packedLength(decided.male),
    };
  });
  io.log(
    JSON.stringify({
      archiveSha256,
      inputSha256: table.inputSha256,
      femaleCount: table.female.length,
      maleCount: table.male.length,
      excludedTitles: table.excludedTitles,
      bytes: Buffer.byteLength(text),
      gzipBytes: gzipSync(text).length,
      comparison,
    }),
  );
  return 0;
}

if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  void runBuildCommand(process.argv.slice(2), {
    log: (line) => {
      console.log(line);
    },
    error: (line) => {
      console.error(line);
    },
    writeModule: (text) => {
      writeFileSync(outputUrl, text);
    },
  }).then((code) => {
    process.exitCode = code;
  });
}
