import { createHash } from "node:crypto";

/**
 * The development fixture: one Warp role carried far enough that the outreach
 * half of the product can be built and demonstrated without waiting for the
 * sourcing half to exist. Company and role facts are grounded in Warp's
 * official site so generated outreach cannot inherit fictional product claims.
 *
 * This module is pure data. Identifiers are derived from stable labels, so a
 * reseed reproduces exactly the same rows and tests may reference them by
 * label rather than by a copied literal.
 */

const identifierNamespace = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";

function uuidFromLabel(label: string): string {
  const namespaceBytes = Buffer.from(
    identifierNamespace.replaceAll("-", ""),
    "hex",
  );
  const digest = createHash("sha1")
    .update(namespaceBytes)
    .update(Buffer.from(label, "utf8"))
    .digest();
  const bytes = Uint8Array.prototype.slice.call(digest, 0, 16);
  // RFC 4122 version 5, variant 10xx.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

/** Derive the stable identifier for one seeded entity. */
export function fixtureId(label: string): string {
  return uuidFromLabel(`provena-os/development-seed/${label}`);
}

function checksum(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export type FixturePipelineState =
  | "client_approved"
  | "client_passed"
  | "cpl_approved"
  | "cpl_rejected"
  | "in_sequence"
  | "interviewing"
  | "introduced"
  | "offer"
  | "published"
  | "replied"
  | "scheduled"
  | "submitted";

export type FixtureEmail = Readonly<{
  address: string;
  /** Enrichment found an address but verification rejected it. */
  verified: boolean;
}>;

export type FixtureCandidate = Readonly<{
  company: string;
  email: FixtureEmail | null;
  finalState: FixturePipelineState;
  headline: string;
  /** Only set where the story needs one; drives the feedback corpus. */
  outcomeReason: string | null;
  name: string;
  score: number;
  slug: string;
  tier: 1 | 2 | 3;
  title: string;
  why: string;
}>;

export const cplMember = Object.freeze({
  displayName: "Hayk G.",
  email: "hayk@example.invalid",
  label: "member:hayk",
});

export const company = Object.freeze({
  brain: Object.freeze([
    Object.freeze({
      section: "what_they_do",
      text: "AI-native employee management platform combining HRIS, payroll, onboarding, global payments, time tracking, tax compliance, benefits, and IT around one employee record.",
    }),
    Object.freeze({
      section: "stage_and_funding",
      text: "Venture-backed by Sound Ventures, Y Combinator, SV Angel, and prominent technology founders.",
    }),
    Object.freeze({
      section: "competitor",
      text: "The alternative is a fragmented stack of separate payroll, HRIS, benefits, IT, and compliance tools.",
    }),
    Object.freeze({
      section: "talent_source",
      text: "Team backgrounds include Ramp, Brex, Google, Dropbox, Apple, Stripe, Palantir, and Gusto.",
    }),
    Object.freeze({
      section: "selling_point",
      text: "One AI-native system automates payroll, compliance, HR, benefits, and IT work for ambitious companies.",
    }),
  ]),
  label: "company:warp",
  name: "Warp",
  primaryDomain: "warp.co",
  slug: "warp",
  timeZone: "America/New_York",
});

export const role = Object.freeze({
  hiringManagerEmail: "sarah@example.invalid",
  hiringManagerName: "Sarah Chen",
  jobDescription: [
    "Warp is hiring a full-time Sales Development Representative in New York.",
    "The role generates qualified meetings through strategic outbound, builds",
    "and iterates sequences for founders, identifies ICP patterns, experiments",
    "with channels, keeps activity current in Attio, and builds repeatable",
    "systems that can scale to more than ten SDRs. Candidates need at least one",
    "year of excellence in a demanding role, strong communication, self-directed",
    "learning, resourcefulness, urgency, and credibility with technical founders.",
    "Warp works in office five days per week and publishes a $105K-$140K range.",
  ].join(" "),
  jobDescriptionUrl:
    "https://www.warp.co/careers/roles/8fa78ab4-b9bf-4856-995a-f0c930aefa2e",
  label: "role:warp-senior-sdr",
  schedulingUrl: "https://cal.example.invalid/sarah-chen/intro",
  slackChannelId: "C0WARPRECRUITING",
  slackChannelName: "warp-recruiting",
  timeZone: "America/New_York",
  title: "Sales Development Representative",
  weeklyApprovalTarget: 3,
});

/**
 * The intake call, stored verbatim with stable line numbers so Brain items can
 * point at the line they came from.
 */
export const transcriptLines: readonly string[] = Object.freeze([
  "Hayk: Thanks for making time. Tell me about the seat.",
  "Sarah: We need an SDR to help build the outbound engine for our next stage of growth.",
  "Hayk: What will they own?",
  "Sarah: Strategic outbound, founder-focused sequences, ICP learning, channel experiments, and clean activity in Attio.",
  "Hayk: Is this mainly an activity-volume role?",
  "Sarah: No. They should document playbooks and build repeatable systems that can eventually support more than ten SDRs.",
  "Hayk: What experience is required?",
  "Sarah: At least one year of excellence in a demanding role. Startup and outbound-tool experience are useful but optional.",
  "Hayk: What personal qualities matter most?",
  "Sarah: Clear communication, self-directed learning, resourcefulness, urgency, resilience, and credibility with technical founders.",
  "Hayk: Where is the role based?",
  "Sarah: New York. The team works in office five days per week.",
  "Hayk: What is the compensation range?",
  "Sarah: The published range is $105K to $140K.",
  "Hayk: What makes the opportunity compelling?",
  "Sarah: They will own messaging, channels, ICP discovery, and the playbook, with paths into AE, sales leadership, or other growth roles.",
]);

export type FixtureBrainItem = Readonly<{
  evidenceLine: number | null;
  section: string;
  stableKey: string;
  text: string;
}>;

/**
 * The approved Role Brain mirrors the grounded synthetic intake above.
 */
export const roleBrainItems: readonly FixtureBrainItem[] = Object.freeze([
  {
    evidenceLine: 8,
    section: "must_have",
    stableKey: "must-have-tenure",
    text: "At least one year of excellence in a demanding role",
  },
  {
    evidenceLine: 4,
    section: "must_have",
    stableKey: "must-have-outbound",
    text: "Can generate qualified meetings through strategic outbound",
  },
  {
    evidenceLine: 10,
    section: "must_have",
    stableKey: "must-have-early-stage",
    text: "Clear communicator who can speak credibly with technical founders",
  },
  {
    evidenceLine: 8,
    section: "nice_to_have",
    stableKey: "nice-to-have-fintech",
    text: "Startup experience",
  },
  {
    evidenceLine: 8,
    section: "nice_to_have",
    stableKey: "nice-to-have-promoted",
    text: "Experience with outbound sales tools such as Lemlist or Attio",
  },
  {
    evidenceLine: 14,
    section: "salary_band",
    stableKey: "salary-band-published",
    text: "$105K-$140K published range",
  },
  {
    evidenceLine: 10,
    section: "anti_pattern",
    stableKey: "anti-pattern-already-ae",
    text: "Needs a fully defined process rather than creating one",
  },
  {
    evidenceLine: 10,
    section: "anti_pattern",
    stableKey: "anti-pattern-too-senior",
    text: "Cannot communicate credibly with technical founders",
  },
  {
    evidenceLine: 8,
    section: "target_company",
    stableKey: "target-company-series-ab",
    text: "Demanding sales, banking, consulting, teaching, or startup environments",
  },
  {
    evidenceLine: 4,
    section: "target_background",
    stableKey: "target-background-zero-to-one",
    text: "Built or improved outbound sequences, playbooks, and repeatable systems",
  },
  {
    evidenceLine: 12,
    section: "location_rule",
    stableKey: "location-us-remote",
    text: "New York, in office five days per week",
  },
  {
    evidenceLine: 2,
    section: "seniority",
    stableKey: "seniority-senior-ic",
    text: "Individual-contributor SDR",
  },
  {
    evidenceLine: 16,
    section: "selling_point",
    stableKey: "selling-point-founding-ae",
    text: "Ownership of messaging, channels, ICP discovery, and the outbound playbook",
  },
  {
    evidenceLine: 16,
    section: "selling_point",
    stableKey: "selling-point-ote",
    text: "Paths into account executive, sales leadership, or other growth roles",
  },
  {
    evidenceLine: 6,
    section: "selling_point",
    stableKey: "selling-point-warm-brand",
    text: "Build systems designed to support a future team of more than ten SDRs",
  },
]);

/**
 * Synthetic Slack workspace identifiers. The seeded connection is
 * workspace-scoped so it never occupies the single global Slack connection slot.
 */
export const slackFixture = Object.freeze({
  appId: "A0PROVENAFIXTURE",
  botUserId: "U0PROVENABOT",
  teamId: "T0PROVENAFIXTURE",
});

/** The Warp Role's own domain: a Role owns one, and the seed owns no other. */
export const sendingDomain = Object.freeze({
  label: "sending-domain:warpcareers",
  name: "warpcareers.example.invalid",
});

/**
 * The Role's three mailboxes on that domain, one human each. Address, the name
 * the recipient sees, and the title are facts about the same person, so
 * they are written together and mail from one person signed by another is not
 * expressible here either.
 *
 * Two are past the readiness gate on both operands and one is two days into
 * warm-up, so both sides of the gate are on screen from the first seed rather
 * than the warming state waiting four days to be reachable. Two sendable
 * mailboxes also make the Role's capacity a multiple of the per-mailbox cap, so
 * a screen showing one mailbox's number as the Role's is visibly wrong.
 */
export const sendingInboxes = Object.freeze([
  Object.freeze({
    healthScore: 96,
    label: "sending-inbox:sarah",
    firstName: "Sarah",
    lastName: "Chen",
    localPart: "sarah",
    title: "Head of Talent",
    warmupStartedDaysAgo: 21,
  }),
  Object.freeze({
    healthScore: 84,
    label: "sending-inbox:mike",
    firstName: "Mike",
    lastName: "Delgado",
    localPart: "mike",
    title: "Recruiting Lead",
    warmupStartedDaysAgo: 12,
  }),
  Object.freeze({
    healthScore: 61,
    label: "sending-inbox:nadia",
    firstName: "Nadia",
    lastName: "Brooks",
    localPart: "nadia",
    title: "Talent Partner",
    warmupStartedDaysAgo: 2,
  }),
]);

const readyPoolSource: readonly (readonly [
  string,
  string,
  string,
  1 | 2 | 3,
  number,
  string,
])[] = Object.freeze([
  [
    "Sam Okafor",
    "Chime",
    "BDR",
    2,
    74,
    "Outbound BDR at scale; less early-stage exposure",
  ],
  [
    "Marcus Lee",
    "Gusto",
    "BDR",
    2,
    76,
    "Strong outbound, but inbound-heavy in the last role",
  ],
  [
    "Dana Cole",
    "Rippling",
    "SDR",
    2,
    71,
    "Early-stage fit, no fintech exposure",
  ],
  [
    "Ivy Nakamura",
    "Mercury",
    "SDR II",
    1,
    91,
    "Built the outbound motion at a Series B fintech",
  ],
  [
    "Theo Blanc",
    "Modern Treasury",
    "SDR",
    1,
    89,
    "Zero-to-one outbound at a payments company",
  ],
  [
    "Ruth Adeyemi",
    "Unit",
    "Sr SDR",
    1,
    88,
    "Two years outbound in embedded finance, promoted in seat",
  ],
  [
    "Caleb Ortiz",
    "Lithic",
    "SDR II",
    1,
    87,
    "Card infrastructure outbound, developer-facing buyers",
  ],
  [
    "Mina Farouk",
    "Increase",
    "SDR",
    1,
    86,
    "API-first fintech, outbound from scratch",
  ],
  [
    "Jonah Pike",
    "Highnote",
    "SDR II",
    2,
    79,
    "Fintech outbound; tenure at the short end of the band",
  ],
  [
    "Amara Diallo",
    "Moov",
    "SDR",
    1,
    85,
    "Early-stage payments outbound, technical buyers",
  ],
  [
    "Felix Brandt",
    "Orum",
    "SDR II",
    2,
    78,
    "Outbound-heavy but no early-stage build",
  ],
  [
    "Talia Rosen",
    "Astra",
    "SDR",
    1,
    84,
    "Built sequences and lists solo at seed stage",
  ],
  [
    "Devon Achebe",
    "Treasury Prime",
    "Sr SDR",
    1,
    90,
    "Owned outbound end to end at a Series B",
  ],
  [
    "Noor Haddad",
    "Bond",
    "SDR II",
    2,
    77,
    "Fintech domain, mixed inbound and outbound",
  ],
  ["Silas Berg", "Solid", "SDR", 2, 75, "Early-stage but inbound-led motion"],
  [
    "Hana Kimura",
    "Alloy",
    "SDR II",
    1,
    86,
    "Risk-tooling outbound, promoted within the seat",
  ],
  [
    "Ezra Mbeki",
    "Sardine",
    "SDR",
    1,
    83,
    "Fraud-prevention outbound to technical buyers",
  ],
  [
    "Iris Lindqvist",
    "Middesk",
    "SDR II",
    2,
    80,
    "Adjacent domain, strong outbound fundamentals",
  ],
  [
    "Cyrus Nazari",
    "Check",
    "SDR",
    1,
    88,
    "Payroll infrastructure outbound at Series B",
  ],
  [
    "Wren Callahan",
    "Finch",
    "SDR II",
    1,
    85,
    "API-first outbound, developer-led adoption",
  ],
  [
    "Bodhi Raman",
    "Method",
    "SDR",
    2,
    76,
    "Fintech outbound, short tenure in seat",
  ],
  [
    "Zoya Petrova",
    "Pave",
    "SDR II",
    1,
    87,
    "Compensation-data outbound, built the motion",
  ],
  [
    "Leo Ferreira",
    "Ramp",
    "SDR",
    1,
    89,
    "Outbound SDR at a fintech unicorn, top-quartile quota",
  ],
  [
    "Odessa Grant",
    "Brex",
    "SDR II",
    1,
    84,
    "Fintech outbound, promoted within the seat",
  ],
  [
    "Nikhil Rao",
    "Plaid",
    "SDR",
    1,
    86,
    "Developer-facing outbound at an API company",
  ],
  [
    "Salma Idrissi",
    "Stripe",
    "SDR II",
    2,
    79,
    "Big-brand outbound, inherited an existing motion",
  ],
  [
    "Gus Halvorsen",
    "Codat",
    "SDR",
    1,
    83,
    "Accounting-API outbound built from scratch",
  ],
  [
    "Perla Vega",
    "Fragment",
    "SDR",
    1,
    85,
    "Ledger-infrastructure outbound at seed stage",
  ],
  [
    "Anton Kovac",
    "Basis Theory",
    "SDR II",
    2,
    78,
    "Tokenization outbound, mostly inbound-assisted",
  ],
  [
    "Juno Castellanos",
    "Straddle",
    "SDR",
    1,
    82,
    "Pay-by-bank outbound, technical buyers",
  ],
  [
    "Marisol Duarte",
    "Peach",
    "SDR II",
    1,
    84,
    "Lending-infrastructure outbound, early-stage build",
  ],
]);

const rejectedSource: readonly (readonly [
  string,
  string,
  string,
  1 | 2 | 3,
  number,
  string,
  string,
])[] = Object.freeze([
  [
    "Preston Vaughn",
    "Affirm",
    "Account Executive",
    3,
    38,
    "Currently an AE — the Brain's hardest anti-pattern",
    "Already made it to AE",
  ],
  [
    "Colette Marchand",
    "Adyen",
    "Enterprise AE",
    3,
    31,
    "Closing role for four years; well past the band",
    "Too senior for the band",
  ],
  [
    "Dmitri Sokolov",
    "Square",
    "Inbound SDR",
    3,
    44,
    "Entirely inbound-qualified pipeline",
    "Inbound-only motion",
  ],
  [
    "Beatrix Lowe",
    "Klarna",
    "SDR Manager",
    3,
    35,
    "Managing a team rather than sitting in the seat",
    "Too senior for the band",
  ],
  [
    "Rafael Sandoval",
    "PayPal",
    "SDR",
    3,
    41,
    "Nine years in the same seat at one large company",
    "Tenure too long",
  ],
]);

const advancedSource: readonly (readonly [
  string,
  string,
  string,
  1 | 2 | 3,
  number,
  string,
  FixturePipelineState,
  string | null,
])[] = Object.freeze([
  [
    "Alex Rivera",
    "Mercury",
    "Sr SDR",
    1,
    92,
    "2.5-year outbound SDR at a Series B fintech, promoted within the seat",
    "in_sequence",
    null,
  ],
  [
    "Marcus Webb",
    "Column",
    "SDR II",
    1,
    83,
    "Outbound at a bank-infrastructure company, developer-facing",
    "in_sequence",
    null,
  ],
  [
    "Lena Cho",
    "Marqeta",
    "SDR",
    2,
    77,
    "Card-issuing outbound, adjacent domain",
    "in_sequence",
    null,
  ],
  [
    "Tom Osei",
    "Melio",
    "SDR II",
    2,
    75,
    "B2B payments outbound, mixed motion",
    "in_sequence",
    null,
  ],
  [
    "Jordan Reyes",
    "Brex",
    "SDR",
    1,
    90,
    "Outbound SDR at a fintech unicorn; 130% of quota",
    "published",
    null,
  ],
  [
    "Priya Shah",
    "Column",
    "SDR II",
    1,
    88,
    "Built outbound at seed stage; fintech-adjacent",
    "replied",
    null,
  ],
  [
    "Sarah Kim",
    "Mercury",
    "SDR",
    1,
    85,
    "Outbound to technical buyers at an API-first company",
    "replied",
    null,
  ],
  [
    "Kim Thu",
    "Plaid",
    "SDR II",
    1,
    87,
    "Developer-facing outbound, promoted within the seat",
    "submitted",
    null,
  ],
  [
    "Ken Ito",
    "Stripe",
    "SDR II",
    1,
    84,
    "Strong outbound fundamentals at a large payments company",
    "client_passed",
    "Wants someone who has built the motion, not run an existing one",
  ],
  [
    "Elena Ruiz",
    "Ramp",
    "SDR",
    1,
    89,
    "Outbound at a Series B fintech; zero-to-one experience",
    "client_approved",
    null,
  ],
  [
    "Dana Fox",
    "Plaid",
    "SDR II",
    1,
    91,
    "Built the outbound motion at an API company from scratch",
    "introduced",
    null,
  ],
  [
    "Nina Park",
    "Unit",
    "Sr SDR",
    1,
    90,
    "Embedded-finance outbound, owned the full motion",
    "scheduled",
    null,
  ],
  [
    "Rob Vance",
    "Modern Treasury",
    "SDR II",
    1,
    88,
    "Payments outbound to engineering buyers",
    "interviewing",
    null,
  ],
  [
    "Omar Haddad",
    "Increase",
    "Sr SDR",
    1,
    93,
    "Built outbound end to end at an API-first fintech",
    "offer",
    null,
  ],
]);

function slugFor(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[^a-z]+/gu, "-")
    .replace(/^-|-$/gu, "");
}

/**
 * Candidates who never reach a sequence carry no address; Jordan Reyes carries
 * one that failed verification, which is what makes a candidate LinkedIn-only
 * (V1-OUT-18) rather than simply unenriched.
 */
function emailFor(
  slug: string,
  finalState: FixturePipelineState,
): FixtureEmail | null {
  if (finalState === "cpl_approved" || finalState === "cpl_rejected") {
    return null;
  }
  if (slug === "jordan-reyes") {
    return Object.freeze({
      address: `${slug}@example.invalid`,
      verified: false,
    });
  }
  return Object.freeze({ address: `${slug}@example.invalid`, verified: true });
}

function candidate(
  name: string,
  companyName: string,
  title: string,
  tier: 1 | 2 | 3,
  score: number,
  why: string,
  finalState: FixturePipelineState,
  outcomeReason: string | null,
): FixtureCandidate {
  const slug = slugFor(name);
  return Object.freeze({
    company: companyName,
    email: emailFor(slug, finalState),
    finalState,
    headline: `${title} at ${companyName}`,
    name,
    outcomeReason,
    score,
    slug,
    tier,
    title,
    why,
  });
}

export const candidates: readonly FixtureCandidate[] = Object.freeze([
  ...readyPoolSource.map(([name, companyName, title, tier, score, why]) =>
    candidate(name, companyName, title, tier, score, why, "cpl_approved", null),
  ),
  ...rejectedSource.map(
    ([name, companyName, title, tier, score, why, reason]) =>
      candidate(
        name,
        companyName,
        title,
        tier,
        score,
        why,
        "cpl_rejected",
        reason,
      ),
  ),
  ...advancedSource.map(
    ([name, companyName, title, tier, score, why, finalState, reason]) =>
      candidate(name, companyName, title, tier, score, why, finalState, reason),
  ),
]);

/**
 * The path each candidate walks to reach its final state, expressed as the
 * transitions after the opening 'surfaced' event. Every seeded candidate is
 * moved along this path through the state machine rather than written
 * directly, so the fixture cannot contain a history the product could not
 * have produced.
 */
export function pathTo(
  finalState: FixturePipelineState,
): readonly FixturePipelineState[] {
  switch (finalState) {
    case "cpl_rejected":
      return ["cpl_rejected"];
    case "cpl_approved":
      return ["cpl_approved"];
    case "published":
      return ["cpl_approved", "published"];
    case "in_sequence":
      return ["cpl_approved", "published", "in_sequence"];
    case "replied":
      return ["cpl_approved", "published", "in_sequence", "replied"];
    case "submitted":
      return [
        "cpl_approved",
        "published",
        "in_sequence",
        "replied",
        "submitted",
      ];
    case "client_passed":
      return [
        "cpl_approved",
        "published",
        "in_sequence",
        "replied",
        "submitted",
        "client_passed",
      ];
    case "client_approved":
      return [
        "cpl_approved",
        "published",
        "in_sequence",
        "replied",
        "submitted",
        "client_approved",
      ];
    case "introduced":
      return [
        "cpl_approved",
        "published",
        "in_sequence",
        "replied",
        "submitted",
        "client_approved",
        "introduced",
      ];
    case "scheduled":
      return [...pathTo("introduced"), "scheduled"];
    case "interviewing":
      return [...pathTo("scheduled"), "interviewing"];
    case "offer":
      return [...pathTo("interviewing"), "offer"];
  }
}

/** The source type recorded on the event that produces each state. */
export function sourceTypeFor(state: FixturePipelineState): string {
  switch (state) {
    case "cpl_approved":
    case "cpl_rejected":
      return "review_action";
    case "published":
      return "campaign_membership";
    case "in_sequence":
      return "sequence_enrollment";
    case "replied":
      return "reply";
    case "submitted":
      return "submission";
    case "client_approved":
    case "client_passed":
      return "submission_decision";
    case "introduced":
    case "scheduled":
    case "interviewing":
    case "offer":
      return "stage_change";
  }
}

export const transcript = Object.freeze({
  capturedDaysAgo: 24,
  checksum: checksum(transcriptLines.join("\n")),
  label: "transcript:warp-senior-sdr-intake",
});

export const roleBrainVersion = Object.freeze({
  checksum: checksum(
    roleBrainItems.map((item) => `${item.stableKey}:${item.text}`).join("\n"),
  ),
  number: 2,
});

export const companyBrainLegacyVersion = Object.freeze({
  checksum: checksum(
    company.brain.map((item) => `${item.section}:${item.text}`).join("\n"),
  ),
  number: 1,
});

export const companyBrainVersion = Object.freeze({
  checksum: checksum(
    JSON.stringify({
      coverage: company.brain.map((item) => ({
        coverage: "supported",
        humanEditReason: null,
        provenance: "ai_researched",
        section: item.section,
      })),
      items: company.brain.map((item) => ({
        origin: "web_researched",
        section: item.section,
        sourceUrls: ["https://www.warp.co/about"],
        stableKey: `${item.section}:primary`,
        text: item.text,
      })),
    }),
  ),
  number: 2,
  sourceChecksum: checksum("https://www.warp.co/about"),
});

/** Sections the Brain covers, so an uncovered field reads as deliberate. */
export const roleBrainSectionCoverage: Readonly<
  Record<string, "covered" | "not_covered">
> = Object.freeze({
  anti_pattern: "covered",
  location_rule: "covered",
  must_have: "covered",
  nice_to_have: "covered",
  salary_band: "covered",
  selling_point: "covered",
  seniority: "covered",
  target_background: "covered",
  target_company: "covered",
});

/**
 * PRD V1-OUT-25 and V1-INT-15. A working Company has a suppression list, and
 * both kinds of entry belong in it: one the provider reported and one the
 * client asked for. Neither resolves to a seeded Person, which is the ordinary
 * case - a do-not-contact list is mostly people who were never sourced.
 */
export const companySuppressions = Object.freeze([
  Object.freeze({
    displayName: "Marcus Lee",
    identifierKind: "email",
    identifierValue: "marcus@example.com",
    label: "suppression-marcus",
    reason: "not_interested",
    sourceType: "provider_unsubscribe",
  }),
  Object.freeze({
    displayName: "Avery Ross",
    identifierKind: "linkedin_url",
    identifierValue: "linkedin.com/in/avery-ross",
    label: "suppression-avery",
    reason: "client_dnc",
    sourceType: "client_list",
  }),
] as const);
