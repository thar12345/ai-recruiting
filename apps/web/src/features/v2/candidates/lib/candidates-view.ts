import {
  sampleCandidates,
  type ContactKind,
  type ContactStatus,
  type SampleCandidate,
} from "../../sample-data/candidates";
import {
  sampleCompanies,
  sampleRoles,
  type SampleCompany,
  type SampleCompanyId,
  type SampleRole,
} from "../../sample-data/shared";
import type { V2Focus } from "../../kit/v2-focus-chips";

export type EnrichState = "running" | "done" | "failed";
export type EnrichStates = Readonly<Partial<Record<string, EnrichState>>>;

export type CandidateRecord = SampleCandidate & {
  readonly companyId: SampleCompanyId;
};

export type CheckedOn =
  { kind: "date"; iso: string } | { kind: "justNow" } | { kind: "notYet" };

export type EffectiveMethod = Readonly<{
  value: string | null;
  status: ContactStatus;
  checked: CheckedOn;
}>;

export type EnrichButtonMode = "enrich" | "rerun" | "running" | "hidden";

type SearchParams = Readonly<Record<string, string | string[] | undefined>>;

export function roleOf(candidate: SampleCandidate): SampleRole {
  const role = sampleRoles.find(({ id }) => id === candidate.roleId);
  if (role === undefined) {
    throw new Error(`Sample candidate ${candidate.id} has an unknown role.`);
  }
  return role;
}

export function companyOf(candidate: SampleCandidate): SampleCompany {
  const role = roleOf(candidate);
  const company = sampleCompanies.find(({ id }) => id === role.companyId);
  if (company === undefined) {
    throw new Error(`Sample role ${role.id} has an unknown company.`);
  }
  return company;
}

export function withCompany(candidate: SampleCandidate): CandidateRecord {
  return { ...candidate, companyId: companyOf(candidate).id };
}

export const candidateRecords: readonly CandidateRecord[] =
  sampleCandidates.map(withCompany);

/** Opted-out and suppressed people are never looked up or contacted again. */
export function isContactBlocked(candidate: SampleCandidate): boolean {
  return candidate.stage === "optedOut" || candidate.suppressedOn !== null;
}

/**
 * What the candidate's details read after the simulated enrichment. A finished
 * run adds the results it found, and every detail reads "checked just now".
 */
export function effectiveMethods(
  candidate: SampleCandidate,
  state: EnrichState | undefined,
): Readonly<Record<ContactKind, EffectiveMethod>> {
  const done = state === "done";

  function read(kind: ContactKind): EffectiveMethod {
    const stored = candidate.contacts[kind];
    const found = done ? candidate.enrichment.result[kind] : undefined;
    const checked: CheckedOn = done
      ? { kind: "justNow" }
      : stored.checkedOn === null
        ? { kind: "notYet" }
        : { kind: "date", iso: stored.checkedOn };

    return {
      value: found === undefined ? stored.value : found.value,
      status: found === undefined ? stored.status : found.status,
      checked,
    };
  }

  return {
    email: read("email"),
    phone: read("phone"),
    linkedin: read("linkedin"),
    x: read("x"),
  };
}

export function isEnriched(
  candidate: SampleCandidate,
  state: EnrichState | undefined,
): boolean {
  return effectiveMethods(candidate, state).email.status !== "pending";
}

export function summarise(
  candidates: readonly SampleCandidate[],
  states: EnrichStates,
): { approved: number; enriched: number; verifiedEmails: number } {
  return {
    approved: candidates.length,
    enriched: candidates.filter((c) => isEnriched(c, states[c.id])).length,
    verifiedEmails: candidates.filter(
      (c) => effectiveMethods(c, states[c.id]).email.status === "verified",
    ).length,
  };
}

export function enrichButtonMode(
  candidate: SampleCandidate,
  state: EnrichState | undefined,
): EnrichButtonMode {
  if (isContactBlocked(candidate)) return "hidden";
  if (state === "running") return "running";
  return isEnriched(candidate, state) ? "rerun" : "enrich";
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Reads `?company=&role=` as the screen's starting focus. Unknown ids fall
 * back to All, and a role that is not the company's own is dropped.
 */
export function parseFocus(searchParams: SearchParams): V2Focus {
  const company = sampleCompanies.find(
    ({ id }) => id === firstValue(searchParams["company"]),
  );
  const role = sampleRoles.find(
    ({ id }) => id === firstValue(searchParams["role"]),
  );

  if (role === undefined) {
    return { companyId: company?.id ?? null, roleId: null };
  }
  if (company !== undefined && company.id !== role.companyId) {
    return { companyId: company.id, roleId: null };
  }

  return { companyId: role.companyId, roleId: role.id };
}

/** An ISO calendar date as the UTC instant the catalogue's date formats read. */
export function isoDate(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}
