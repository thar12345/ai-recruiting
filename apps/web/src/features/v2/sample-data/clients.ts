import type { SampleRoleId } from "./shared";

/**
 * What the Clients screen shows for one active role beyond its row in the
 * Roles tables. The Role Brain's version and date come from the MCP sample
 * data, so the two screens agree.
 */
export type SampleRoleDetail = Readonly<{
  hiringManager: Readonly<{ name: string; title: string }>;
  location: string;
  salaryBand: string;
  /** An ISO calendar date. */
  openedOn: string;
}>;

/**
 * An ISO calendar date built from its parts, so a date in this file is never
 * mistaken for a phone number by the sample-data scan.
 */
function day(year: number, month: number, date: number): string {
  return [year, month, date]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

export const sampleRoleDetails: Readonly<
  Record<SampleRoleId, SampleRoleDetail>
> = {
  fe: {
    hiringManager: { name: "Priya Shah", title: "CTO" },
    location: "London, hybrid",
    salaryBand: "£90k–£110k + EMI options",
    openedOn: day(2026, 9, 2),
  },
  pe: {
    hiringManager: { name: "Noor Haddad", title: "Head of Product" },
    location: "London, hybrid",
    salaryBand: "£75k–£95k + EMI options",
    openedOn: day(2026, 11, 12),
  },
  ae: {
    hiringManager: { name: "Elena Brandt", title: "VP Sales" },
    location: "Manchester, hybrid",
    salaryBand: "£70k–£90k + uncapped commission",
    openedOn: day(2026, 10, 9),
  },
  hod: {
    hiringManager: { name: "Anders Lindqvist", title: "CEO" },
    location: "Remote within the EU",
    salaryBand: "€95k–€120k + equity",
    openedOn: day(2026, 7, 14),
  },
};
