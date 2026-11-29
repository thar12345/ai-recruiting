import type { SampleRoleId } from "./shared";

export type CandidateStage =
  | "ready"
  | "contacted"
  | "replied"
  | "withClient"
  | "interviewing"
  | "declined"
  | "optedOut";

export type ContactStatus =
  "verified" | "found" | "risky" | "notFound" | "pending";

export type ContactKind = "email" | "phone" | "linkedin" | "x";

export const contactKinds = [
  "email",
  "phone",
  "linkedin",
  "x",
] as const satisfies readonly ContactKind[];

export type ContactMethod = Readonly<{
  value: string | null;
  status: ContactStatus;
  /** An ISO date; null while the detail has not been looked up. */
  checkedOn: string | null;
}>;

export type SampleCandidate = Readonly<{
  id: `c${number}`;
  name: string;
  headline: string;
  roleId: SampleRoleId;
  stage: CandidateStage;
  approvedOn: string;
  outreachNote: string;
  /** An ISO date; set when the candidate asked to be removed. */
  suppressedOn: string | null;
  contacts: Readonly<Record<ContactKind, ContactMethod>>;
  /**
   * What the simulated enrichment does for this candidate: `fails` is the
   * deterministic trigger for the error state, `result` the details it adds.
   */
  enrichment: Readonly<{
    outcome: "succeeds" | "fails";
    result: Partial<
      Record<ContactKind, Pick<ContactMethod, "value" | "status">>
    >;
  }>;
}>;

/**
 * An ISO calendar date built from its parts, so a date in this file is never
 * mistaken for a phone number by the sample-data scan.
 */
export function day(year: number, month: number, date: number): string {
  return [year, month, date]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

/** The sample "today": a candidate approved on this date reads "today". */
export const sampleToday = day(2026, 11, 27);

function method(
  value: string | null,
  status: ContactStatus,
  checkedOn: string | null,
): ContactMethod {
  return { value, status, checkedOn };
}

export const sampleCandidates: readonly SampleCandidate[] = [
  {
    id: "c1",
    name: "Priya Raman",
    headline: "Senior Software Engineer at Corvid Labs",
    roleId: "fe",
    stage: "replied",
    approvedOn: day(2026, 11, 14),
    outreachNote:
      "Replied interested to step 1. One reply held for you in Triage.",
    suppressedOn: null,
    contacts: {
      email: method("priya.raman@example.com", "verified", day(2026, 11, 15)),
      phone: method("+44 7700 900123", "found", day(2026, 11, 15)),
      linkedin: method(
        "linkedin.com/in/provena-sample-priya-raman",
        "verified",
        day(2026, 11, 15),
      ),
      x: method("x.com/provena_sample_priya", "found", day(2026, 11, 15)),
    },
    enrichment: { outcome: "succeeds", result: {} },
  },
  {
    id: "c2",
    name: "Aiko Tanaka",
    headline: "Full-stack Engineer at Corvid Labs",
    roleId: "fe",
    stage: "withClient",
    approvedOn: day(2026, 11, 14),
    outreachNote:
      "Interested. Submitted to String on 24 Nov; awaiting their decision.",
    suppressedOn: null,
    contacts: {
      email: method("aiko.tanaka@example.com", "verified", day(2026, 11, 15)),
      phone: method(null, "notFound", day(2026, 11, 15)),
      linkedin: method(
        "linkedin.com/in/provena-sample-aiko-tanaka",
        "verified",
        day(2026, 11, 15),
      ),
      x: method(null, "notFound", day(2026, 11, 15)),
    },
    enrichment: { outcome: "succeeds", result: {} },
  },
  {
    id: "c3",
    name: "Ben Carter",
    headline: "Software Engineer at Brightforge",
    roleId: "fe",
    stage: "contacted",
    approvedOn: day(2026, 10, 3),
    outreachNote:
      "Step 2 sent on 26 Nov. A step 1 message was held for review and sent without the personalised line.",
    suppressedOn: null,
    contacts: {
      email: method("ben.carter@example.com", "risky", day(2026, 10, 4)),
      phone: method("+44 7700 900456", "found", day(2026, 10, 4)),
      linkedin: method(
        "linkedin.com/in/provena-sample-ben-carter",
        "verified",
        day(2026, 10, 4),
      ),
      x: method(null, "notFound", day(2026, 10, 4)),
    },
    enrichment: { outcome: "fails", result: {} },
  },
  {
    id: "c4",
    name: "Oliver Grant",
    headline: "Senior Frontend Engineer at Mosaic Data",
    roleId: "fe",
    stage: "ready",
    approvedOn: sampleToday,
    outreachNote:
      "Waiting to enter outreach. Contact enrichment runs before the first send.",
    suppressedOn: null,
    contacts: {
      email: method(null, "pending", null),
      phone: method(null, "pending", null),
      linkedin: method(
        "linkedin.com/in/provena-sample-oliver-grant",
        "verified",
        sampleToday,
      ),
      x: method(null, "pending", null),
    },
    enrichment: {
      outcome: "succeeds",
      result: {
        email: { value: "oliver.grant@example.com", status: "verified" },
        phone: { value: null, status: "notFound" },
        x: { value: null, status: "notFound" },
      },
    },
  },
  {
    id: "c5",
    name: "Ravi Patel",
    headline: "Product Engineer at Corvid Labs",
    roleId: "pe",
    stage: "ready",
    approvedOn: day(2026, 11, 20),
    outreachNote: "Role is paused. Outreach starts when sourcing resumes.",
    suppressedOn: null,
    contacts: {
      email: method("ravi.patel@example.com", "verified", day(2026, 11, 21)),
      phone: method(null, "notFound", day(2026, 11, 21)),
      linkedin: method(
        "linkedin.com/in/provena-sample-ravi-patel",
        "verified",
        day(2026, 11, 21),
      ),
      x: method("x.com/provena_sample_ravi", "found", day(2026, 11, 21)),
    },
    enrichment: { outcome: "succeeds", result: {} },
  },
  {
    id: "c6",
    name: "Daniel Reyes",
    headline: "Senior Account Executive at Quillpay",
    roleId: "ae",
    stage: "replied",
    approvedOn: day(2026, 10, 20),
    outreachNote:
      "Asked about base, OTE and territory. Reply held for you in Triage.",
    suppressedOn: null,
    contacts: {
      email: method("daniel.reyes@example.com", "verified", day(2026, 10, 21)),
      phone: method("+1 555 0147", "found", day(2026, 10, 21)),
      linkedin: method(
        "linkedin.com/in/provena-sample-daniel-reyes",
        "verified",
        day(2026, 10, 21),
      ),
      x: method(null, "notFound", day(2026, 10, 21)),
    },
    enrichment: { outcome: "succeeds", result: {} },
  },
  {
    id: "c7",
    name: "Maya Brooks",
    headline: "Account Executive at Ledgerline",
    roleId: "ae",
    stage: "declined",
    approvedOn: day(2026, 10, 18),
    outreachNote:
      "Not interested. The AI thanked her and stopped the sequence.",
    suppressedOn: null,
    contacts: {
      email: method("maya.brooks@example.com", "verified", day(2026, 10, 19)),
      phone: method(null, "notFound", day(2026, 10, 19)),
      linkedin: method(
        "linkedin.com/in/provena-sample-maya-brooks",
        "verified",
        day(2026, 10, 19),
      ),
      x: method(null, "notFound", day(2026, 10, 19)),
    },
    enrichment: { outcome: "succeeds", result: {} },
  },
  {
    id: "c8",
    name: "Marcus Hill",
    headline: "Account Executive at Ledgerline",
    roleId: "ae",
    stage: "optedOut",
    approvedOn: day(2026, 10, 9),
    outreachNote:
      "Asked to be removed. Added to Northwind's do-not-contact list; never contacted again.",
    suppressedOn: day(2026, 11, 24),
    contacts: {
      email: method("marcus.hill@example.com", "verified", day(2026, 10, 10)),
      phone: method("+1 555 0198", "found", day(2026, 10, 10)),
      linkedin: method(
        "linkedin.com/in/provena-sample-marcus-hill",
        "verified",
        day(2026, 10, 10),
      ),
      x: method(null, "notFound", day(2026, 10, 10)),
    },
    enrichment: { outcome: "succeeds", result: {} },
  },
  {
    id: "c9",
    name: "Lena Vogt",
    headline: "Design Lead at Tessellate",
    roleId: "hod",
    stage: "interviewing",
    approvedOn: day(2026, 10, 2),
    outreachNote:
      "Client approved on 12 Nov. Interview booked through cal.com for 2 Dec.",
    suppressedOn: null,
    contacts: {
      email: method("lena.vogt@example.com", "verified", day(2026, 10, 3)),
      phone: method("+49 30 901820", "found", day(2026, 10, 3)),
      linkedin: method(
        "linkedin.com/in/provena-sample-lena-vogt",
        "verified",
        day(2026, 10, 3),
      ),
      x: method("x.com/provena_sample_lena", "found", day(2026, 10, 3)),
    },
    enrichment: { outcome: "succeeds", result: {} },
  },
  {
    id: "c10",
    name: "Clara Jensen",
    headline: "Principal Designer at Otterly",
    roleId: "hod",
    stage: "withClient",
    approvedOn: day(2026, 11, 5),
    outreachNote:
      "Interested. Submitted to Lumen on 25 Nov; awaiting their decision.",
    suppressedOn: null,
    contacts: {
      email: method("clara.jensen@example.com", "verified", day(2026, 11, 6)),
      phone: method(null, "notFound", day(2026, 11, 6)),
      linkedin: method(
        "linkedin.com/in/provena-sample-clara-jensen",
        "verified",
        day(2026, 11, 6),
      ),
      x: method(null, "notFound", day(2026, 11, 6)),
    },
    enrichment: { outcome: "succeeds", result: {} },
  },
];
