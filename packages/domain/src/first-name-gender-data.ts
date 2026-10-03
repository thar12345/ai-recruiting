// NOT GENERATED. This table is empty until the SSA archive is supplied.
// Regenerate: pnpm exec tsx scripts/domain/build-first-name-gender-data.ts --archive <path to names.zip>
// Source: U.S. Social Security Administration, "Baby Names from Social Security
//   Card Applications - National Data", https://www.ssa.gov/oact/babynames/names.zip,
//   files yob1940.txt to yob2010.txt.
// Licence: public domain. A work of the U.S. federal government (17 U.S.C. § 105);
//   catalogued on data.gov under CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/).
// Method: counts pooled across the years above; a name is listed when it has at
//   least 100 recorded births and at least 9 in 10 of them are one sex.
// Limits: US births only. Coverage of names from other countries is weak, and the
//   recorded value is sex on a card application, not a person's gender.
// Plain literals on purpose: a bundler can prove them side-effect free and drop
// the table from any bundle that does not use it.
export const firstNameGenderData = {
  marker: "provena:first-name-gender-data:v1",
  source: {
    url: "https://www.ssa.gov/oact/babynames/names.zip",
    firstYear: 1940,
    lastYear: 2010,
    minimumOccurrences: 100,
    decisionShare: "9/10",
    archiveSha256: null as string | null,
    inputSha256: null as string | null,
    femaleCount: 0,
    maleCount: 0,
  },
  female: "provena:first-name-gender-data:v1",
  male: "provena:first-name-gender-data:v1",
};
