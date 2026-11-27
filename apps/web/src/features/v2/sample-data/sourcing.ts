import { sampleAccount, type SampleRoleId } from "./shared";

/**
 * Synthetic Autonomous Sourcing records for the /v2 Sourcing screen. Product
 * words (verdicts, statuses, pause reasons) are machine values the screen maps
 * to message keys; names, figures and quotes are the records themselves.
 */
export const sourcingViews = [
  "queue",
  "personas",
  "targets",
  "cycles",
  "learnings",
  "settings",
] as const;
export type SourcingView = (typeof sourcingViews)[number];

export type SourcingVerdict = "strong" | "maybe" | "secondLook";
export type SourcingReading = "met" | "unclear" | "notMet";

export const sourcingRejectReasons = [
  "wrong_level",
  "wrong_background",
  "wrong_company_type",
  "company_too_strong",
  "job_hopper",
  "location",
  "other",
] as const;
export type SourcingRejectReason = (typeof sourcingRejectReasons)[number];

export type SamplePause =
  | { reason: "queue_full"; count: number; limit: number }
  | { reason: "monthly_cap_reached"; date: string }
  | {
      reason:
        | "low_approval"
        | "targets_exhausted"
        | "role_inactive"
        | "role_brain_not_approved";
    };

export type SampleSourcingResult = {
  about: string;
  checks: readonly {
    evidence: string | null;
    mustHave: string;
    reading: SourcingReading;
  }[];
  company: string;
  education: readonly { degree: string; school: string; years: string }[];
  experience: readonly {
    company: string;
    dates: string;
    description: string;
    length: string;
    location: string;
    title: string;
  }[];
  headline: string;
  id: string;
  linkedinUrl: string;
  location: string;
  name: string;
  openness: { score: number; signals: string };
  personaCompany: string;
  skills: readonly string[];
  stillToCheck: string;
  tenure: string;
  title: string;
  verdict: SourcingVerdict;
};

export type SamplePersona = {
  company: string;
  education: "any";
  employment: "current" | "currentOrFormer";
  experience: { maxYears: number; minYears: number };
  id: string;
  locations: readonly string[];
  minTenureMonths: number;
  origin:
    | { cycle: number; kind: "agent"; roleBrainVersion: number | null }
    | { kind: "member"; name: string };
  rationale: string;
  titles: readonly string[];
  version: number;
};

export type SampleTarget = {
  approved: number | null;
  company: string;
  id: string;
  pinned: boolean;
  rank: number | null;
  reason: string;
  rejected: number | null;
  source: "mentioned" | "market" | "recommended" | "member";
  status: "searching" | "queued" | "exhausted" | "droppedAboveClient";
};

export type SampleCycle = {
  companies: number;
  costUsd: number;
  number: number;
  profiles: number;
  startedOn: { day: number; month: number; year: number };
  status: "reviewing" | "completed";
  trigger: "threshold" | "switchOn";
  verdicts: { maybe: number; no: number; strong: number };
};

export type SampleLearning = {
  author: { kind: "agent" } | { kind: "member"; name: string };
  decisions: number;
  id: string;
  text: string;
};

export type SampleExclusion = {
  company: string;
  id: string;
  kind: "client" | "member";
  note: string;
};

export type SampleMonthlyCapUsd = 250 | 500 | 1000 | null;

export type SampleRoleSourcing = {
  approvedThisWeek: number;
  cycles: readonly SampleCycle[];
  enabled: boolean;
  exclusions: readonly SampleExclusion[];
  learnings: readonly SampleLearning[];
  monthlyCapUsd: SampleMonthlyCapUsd;
  pause: SamplePause | null;
  personas: readonly SamplePersona[];
  queue: readonly SampleSourcingResult[];
  roleId: SampleRoleId;
  spendThisMonthUsd: number;
  suggestion: { evidence: string; id: string; text: string } | null;
  targets: readonly SampleTarget[];
  unavailableViews: readonly SourcingView[];
  weeklyApprovalTarget: number;
};

export const sampleMonthlyCapOptions = [250, 500, 1000, null] as const;

export const sampleSourcingPolicy = {
  version: 3,
  spendCapPerCycleUsd: 75,
  companiesPerCycle: 15,
  profilesPerCompany: 50,
  rejectionSampleRate: 0.1,
  pauseQueueAbove: 150,
  learningLinesPerRole: 15,
} as const;

function linkedinUrl(handle: string): string {
  return `https://www.linkedin.com/in/provena-sample-${handle}`;
}

const secondLookNote =
  "The judge said no; this is a 10% sample to catch good people it turned away";

const founding: SampleRoleSourcing = {
  roleId: "fe",
  enabled: true,
  pause: null,
  monthlyCapUsd: 500,
  weeklyApprovalTarget: 10,
  approvedThisWeek: 6,
  spendThisMonthUsd: 212,
  unavailableViews: [],
  queue: [
    {
      id: "c3",
      name: "Rahul Mehta",
      headline: "Software Engineer at Tessellate",
      title: "Software Engineer",
      company: "Tessellate",
      personaCompany: "Tessellate",
      location: "London, UK",
      tenure: "3 yrs",
      verdict: "maybe",
      linkedinUrl: linkedinUrl("rahul-mehta"),
      about:
        "Front-end leaning engineer working on editors and collaborative tools.",
      experience: [
        {
          title: "Software Engineer",
          company: "Tessellate",
          dates: "Nov 2023 – Present",
          length: "3 yrs",
          location: "London, UK",
          description:
            "Rebuilt the editor in TypeScript and React. Three years on Tessellate's core product.",
        },
        {
          title: "Graduate Engineer",
          company: "Halden Bank",
          dates: "Sep 2021 – Oct 2023",
          length: "2 yrs 2 mos",
          location: "London, UK",
          description: "Internal trading tools in Java and Angular.",
        },
      ],
      education: [
        {
          school: "University of Warwick",
          degree: "BSc Computer Science",
          years: "2018 – 2021",
        },
      ],
      skills: ["TypeScript", "React", "Collaborative editing", "Java"],
      checks: [
        {
          reading: "met",
          mustHave: "Shipped production TypeScript in a product team",
          evidence: "Rebuilt the editor in TypeScript and React",
        },
        {
          reading: "met",
          mustHave: "3+ years building user-facing product",
          evidence: "3 years on Tessellate's core product",
        },
        {
          reading: "unclear",
          mustHave: "Worked at a seed or Series A startup",
          evidence: null,
        },
      ],
      stillToCheck: "Company stage when he joined",
      openness: { score: 20, signals: "leadership exits" },
    },
    {
      id: "c4",
      name: "Grace Liu",
      headline: "Senior Engineer at Ledgerline",
      title: "Senior Engineer",
      company: "Ledgerline",
      personaCompany: "Ledgerline",
      location: "London, UK",
      tenure: "4 yrs",
      verdict: "secondLook",
      linkedinUrl: linkedinUrl("grace-liu"),
      about:
        "Backend and internal tooling. I like making other engineers faster.",
      experience: [
        {
          title: "Senior Engineer",
          company: "Ledgerline",
          dates: "Nov 2022 – Present",
          length: "4 yrs",
          location: "London, UK",
          description:
            "TypeScript services and internal UI. Joined Ledgerline at seed.",
        },
        {
          title: "Software Engineer",
          company: "Kestrel Data",
          dates: "Jul 2019 – Oct 2022",
          length: "3 yrs 4 mos",
          location: "London, UK",
          description: "Data pipelines and internal admin tools.",
        },
      ],
      education: [
        {
          school: "University of Edinburgh",
          degree: "BSc Informatics",
          years: "2015 – 2019",
        },
      ],
      skills: ["TypeScript", "Node.js", "PostgreSQL", "Internal tools"],
      checks: [
        {
          reading: "met",
          mustHave: "Shipped production TypeScript in a product team",
          evidence: "TypeScript services and internal UI",
        },
        {
          reading: "notMet",
          mustHave: "3+ years building user-facing product",
          evidence: null,
        },
        {
          reading: "met",
          mustHave: "Worked at a seed or Series A startup",
          evidence: "Joined Ledgerline at seed",
        },
      ],
      stillToCheck: secondLookNote,
      openness: { score: 20, signals: "headcount shrinking" },
    },
    {
      id: "c2",
      name: "Aiko Tanaka",
      headline: "Full-stack Engineer at Corvid Labs",
      title: "Full-stack Engineer",
      company: "Corvid Labs",
      personaCompany: "Corvid Labs",
      location: "London, UK",
      tenure: "1 yr 8 mos",
      verdict: "strong",
      linkedinUrl: linkedinUrl("aiko-tanaka"),
      about:
        "I build developer-facing products. Currently leading the dashboard for Corvid Labs' TypeScript SDK.",
      experience: [
        {
          title: "Full-stack Engineer",
          company: "Corvid Labs",
          dates: "Apr 2025 – Present",
          length: "1 yr 8 mos",
          location: "London, UK",
          description:
            "Lead on the TypeScript SDK dashboard. Joined Corvid Labs at Series A.",
        },
        {
          title: "Software Engineer",
          company: "Hexwork",
          dates: "Jun 2022 – Mar 2025",
          length: "2 yrs 10 mos",
          location: "London, UK",
          description:
            "Customer-facing developer tools: the CLI and web console.",
        },
      ],
      education: [
        {
          school: "Imperial College London",
          degree: "MEng Computing",
          years: "2017 – 2021",
        },
      ],
      skills: [
        "TypeScript",
        "React",
        "Next.js",
        "PostgreSQL",
        "Developer tools",
      ],
      checks: [
        {
          reading: "met",
          mustHave: "Shipped production TypeScript in a product team",
          evidence: "Lead on the TypeScript SDK dashboard",
        },
        {
          reading: "met",
          mustHave: "3+ years building user-facing product",
          evidence: "4 years on customer-facing developer tools",
        },
        {
          reading: "met",
          mustHave: "Worked at a seed or Series A startup",
          evidence: "Joined Corvid Labs at Series A",
        },
      ],
      stillToCheck: "Whether she is open to hybrid",
      openness: { score: 50, signals: "down round, leadership exits" },
    },
    {
      id: "c1",
      name: "Tom Okafor",
      headline: "Product Engineer at Quillpay · TypeScript, payments",
      title: "Product Engineer",
      company: "Quillpay",
      personaCompany: "Quillpay",
      location: "London, UK",
      tenure: "2 yrs 4 mos",
      verdict: "strong",
      linkedinUrl: linkedinUrl("tom-okafor"),
      about:
        "Product engineer who likes owning features end to end, from API design to the last pixel. Mostly TypeScript and React, some Go.",
      experience: [
        {
          title: "Product Engineer",
          company: "Quillpay",
          dates: "Aug 2024 – Present",
          length: "2 yrs 4 mos",
          location: "London, UK",
          description:
            "Built and shipped the TypeScript checkout SDK used by 2,000 merchants.",
        },
        {
          title: "Software Engineer",
          company: "Paygrove",
          dates: "Mar 2021 – Jul 2024",
          length: "3 yrs 5 mos",
          location: "London, UK",
          description:
            "Engineer #6 at a seed-stage payments startup. Built the merchant dashboard and onboarding flows.",
        },
        {
          title: "Junior Developer",
          company: "Fernhill Digital",
          dates: "Sep 2019 – Feb 2021",
          length: "1 yr 6 mos",
          location: "Manchester, UK",
          description: "Client web projects in React and Node.",
        },
      ],
      education: [
        {
          school: "University of Manchester",
          degree: "BSc Computer Science",
          years: "2016 – 2019",
        },
      ],
      skills: ["TypeScript", "React", "Node.js", "Go", "Payments APIs"],
      checks: [
        {
          reading: "met",
          mustHave: "Shipped production TypeScript in a product team",
          evidence:
            "Built and shipped the TypeScript checkout SDK used by 2,000 merchants",
        },
        {
          reading: "met",
          mustHave: "3+ years building user-facing product",
          evidence: "5 years building customer-facing payments features",
        },
        {
          reading: "met",
          mustHave: "Worked at a seed or Series A startup",
          evidence: "Engineer #6 at a seed-stage payments startup",
        },
      ],
      stillToCheck: "Salary expectations",
      openness: { score: 60, signals: "layoffs, headcount shrinking" },
    },
  ],
  personas: [
    {
      id: "p1",
      company: "Corvid Labs",
      version: 2,
      titles: [
        "Software Engineer",
        "Senior Software Engineer",
        "Full-stack Engineer",
      ],
      employment: "currentOrFormer",
      experience: { minYears: 3, maxYears: 8 },
      minTenureMonths: 12,
      locations: ["London"],
      education: "any",
      rationale:
        "Named by the client. Product engineers on the SDK and dashboard teams.",
      origin: { kind: "agent", cycle: 3, roleBrainVersion: 3 },
    },
    {
      id: "p2",
      company: "Quillpay",
      version: 1,
      titles: ["Senior Software Engineer", "Product Engineer"],
      employment: "current",
      experience: { minYears: 3, maxYears: 8 },
      minTenureMonths: 12,
      locations: ["London", "remote UK"],
      education: "any",
      rationale:
        "Layoffs hit engineering. TypeScript product teams with startup experience.",
      origin: { kind: "agent", cycle: 2, roleBrainVersion: null },
    },
    {
      id: "p3",
      company: "Tessellate",
      version: 3,
      titles: ["Software Engineer", "Founding Engineer"],
      employment: "currentOrFormer",
      experience: { minYears: 3, maxYears: 6 },
      minTenureMonths: 18,
      locations: ["London"],
      education: "any",
      rationale: "Early engineers at a developer tools startup.",
      origin: { kind: "member", name: sampleAccount.name },
    },
  ],
  targets: [
    {
      id: "t1",
      rank: 1,
      company: "Corvid Labs",
      source: "mentioned",
      reason: "Named in the Role Brain",
      status: "searching",
      approved: 6,
      rejected: 4,
      pinned: false,
    },
    {
      id: "t2",
      rank: 2,
      company: "Quillpay",
      source: "market",
      reason: "Layoffs and shrinking headcount; similar stack",
      status: "searching",
      approved: 5,
      rejected: 3,
      pinned: false,
    },
    {
      id: "t3",
      rank: 3,
      company: "Tessellate",
      source: "recommended",
      reason: "Developer tools company of a similar size",
      status: "queued",
      approved: 2,
      rejected: 2,
      pinned: false,
    },
    {
      id: "t4",
      rank: 4,
      company: "Ledgerline",
      source: "market",
      reason: "Shrinking engineering team",
      status: "queued",
      approved: 1,
      rejected: 3,
      pinned: false,
    },
    {
      id: "t5",
      rank: 5,
      company: "Brightforge",
      source: "recommended",
      reason: "Early-stage AI infrastructure team",
      status: "exhausted",
      approved: 0,
      rejected: 5,
      pinned: false,
    },
    {
      id: "t6",
      rank: 6,
      company: "Otterly",
      source: "member",
      reason: `Pinned by ${sampleAccount.name}`,
      status: "queued",
      approved: null,
      rejected: null,
      pinned: true,
    },
    {
      id: "t7",
      rank: null,
      company: "Juniper Health",
      source: "recommended",
      reason: "Too large compared with the client",
      status: "droppedAboveClient",
      approved: null,
      rejected: null,
      pinned: false,
    },
  ],
  cycles: [
    {
      number: 3,
      trigger: "threshold",
      status: "reviewing",
      companies: 12,
      profiles: 412,
      verdicts: { strong: 14, maybe: 7, no: 36 },
      costUsd: 41.2,
      startedOn: { year: 2026, month: 11, day: 25 },
    },
    {
      number: 2,
      trigger: "threshold",
      status: "completed",
      companies: 10,
      profiles: 388,
      verdicts: { strong: 9, maybe: 11, no: 40 },
      costUsd: 38.9,
      startedOn: { year: 2026, month: 11, day: 18 },
    },
    {
      number: 1,
      trigger: "switchOn",
      status: "completed",
      companies: 8,
      profiles: 301,
      verdicts: { strong: 6, maybe: 9, no: 33 },
      costUsd: 29.4,
      startedOn: { year: 2026, month: 11, day: 10 },
    },
  ],
  learnings: [
    {
      id: "l1",
      text: "Prefer engineers who shipped customer-facing features over platform-only work",
      decisions: 7,
      author: { kind: "agent" },
    },
    {
      id: "l2",
      text: "Reject candidates whose only startup experience is under 6 months",
      decisions: 4,
      author: { kind: "agent" },
    },
    {
      id: "l3",
      text: "Agency or consulting backgrounds are usually rejected",
      decisions: 5,
      author: { kind: "agent" },
    },
    {
      id: "l4",
      text: "Open-source maintainers of TypeScript libraries are strong",
      decisions: 3,
      author: { kind: "member", name: sampleAccount.name },
    },
  ],
  suggestion: {
    id: "s1",
    text: "Approved candidates often lack the TypeScript must-have. Change it to “TypeScript or a similar typed language”?",
    evidence: "6 approvals without the must-have, across cycles 2 and 3",
  },
  exclusions: [
    {
      id: "x1",
      company: "String",
      kind: "client",
      note: "Never source from the client",
    },
    {
      id: "x2",
      company: "Northwind",
      kind: "member",
      note: "Another Provena client",
    },
  ],
};

const product: SampleRoleSourcing = {
  roleId: "pe",
  enabled: true,
  pause: { reason: "low_approval" },
  monthlyCapUsd: 500,
  weeklyApprovalTarget: 8,
  approvedThisWeek: 1,
  spendThisMonthUsd: 96,
  unavailableViews: [],
  queue: [],
  personas: [
    {
      id: "p1",
      company: "Corvid Labs",
      version: 1,
      titles: ["Product Engineer", "Frontend Engineer"],
      employment: "current",
      experience: { minYears: 2, maxYears: 6 },
      minTenureMonths: 12,
      locations: ["London"],
      education: "any",
      rationale: "Frontend-leaning engineers on a developer product.",
      origin: { kind: "agent", cycle: 1, roleBrainVersion: null },
    },
  ],
  targets: [
    {
      id: "t1",
      rank: 1,
      company: "Corvid Labs",
      source: "recommended",
      reason: "Developer tools company with a strong frontend team",
      status: "searching",
      approved: 1,
      rejected: 9,
      pinned: false,
    },
    {
      id: "t2",
      rank: 2,
      company: "Mosaic Data",
      source: "market",
      reason: "Growing developer tools team",
      status: "queued",
      approved: 0,
      rejected: 4,
      pinned: false,
    },
  ],
  cycles: [
    {
      number: 2,
      trigger: "threshold",
      status: "completed",
      companies: 4,
      profiles: 160,
      verdicts: { strong: 2, maybe: 5, no: 41 },
      costUsd: 22.1,
      startedOn: { year: 2026, month: 11, day: 20 },
    },
    {
      number: 1,
      trigger: "switchOn",
      status: "completed",
      companies: 4,
      profiles: 171,
      verdicts: { strong: 3, maybe: 6, no: 38 },
      costUsd: 23.8,
      startedOn: { year: 2026, month: 11, day: 12 },
    },
  ],
  learnings: [
    {
      id: "l1",
      text: "Frontend-only profiles are usually rejected for this role",
      decisions: 5,
      author: { kind: "agent" },
    },
  ],
  suggestion: null,
  exclusions: [
    {
      id: "x1",
      company: "String",
      kind: "client",
      note: "Never source from the client",
    },
  ],
};

const accountExecutive: SampleRoleSourcing = {
  roleId: "ae",
  enabled: true,
  pause: null,
  monthlyCapUsd: 500,
  weeklyApprovalTarget: 8,
  approvedThisWeek: 3,
  spendThisMonthUsd: 74,
  unavailableViews: [],
  queue: [
    {
      id: "a1",
      name: "Nina Park",
      headline: "Mid-market Account Executive at Ledgerline",
      title: "Mid-market Account Executive",
      company: "Ledgerline",
      personaCompany: "Ledgerline",
      location: "New York, US",
      tenure: "2 yrs 1 mo",
      verdict: "strong",
      linkedinUrl: linkedinUrl("nina-park"),
      about: "Closer for mid-market SaaS. Consistently over quota.",
      experience: [
        {
          title: "Mid-market Account Executive",
          company: "Ledgerline",
          dates: "Oct 2024 – Present",
          length: "2 yrs 1 mo",
          location: "New York, US",
          description:
            "Closed 31 mid-market deals in 2025. 120% of a $750k quota.",
        },
        {
          title: "SMB Account Executive",
          company: "Corbel Software",
          dates: "Jan 2022 – Sep 2024",
          length: "2 yrs 9 mos",
          location: "New York, US",
          description: "SMB deals for a payroll product.",
        },
        {
          title: "Sales Development Representative",
          company: "Corbel Software",
          dates: "Jun 2020 – Dec 2021",
          length: "1 yr 7 mos",
          location: "New York, US",
          description: "Outbound prospecting.",
        },
      ],
      education: [
        {
          school: "New York University",
          degree: "BA Economics",
          years: "2016 – 2020",
        },
      ],
      skills: ["Mid-market sales", "MEDDICC", "Salesforce", "Negotiation"],
      checks: [
        {
          reading: "met",
          mustHave: "2+ years closing mid-market SaaS deals",
          evidence: "Closed 31 mid-market deals in 2025",
        },
        {
          reading: "met",
          mustHave: "Has carried a quota above $600k",
          evidence: "120% of a $750k quota",
        },
      ],
      stillToCheck: "Whether she manages SDRs",
      openness: { score: 20, signals: "headcount shrinking" },
    },
    {
      id: "a2",
      name: "Chris Adeyemi",
      headline: "Account Executive at Quillpay",
      title: "Account Executive",
      company: "Quillpay",
      personaCompany: "Quillpay",
      location: "New York, US",
      tenure: "1 yr 3 mos",
      verdict: "maybe",
      linkedinUrl: linkedinUrl("chris-adeyemi"),
      about: "Fintech sales across mid-market and enterprise accounts.",
      experience: [
        {
          title: "Account Executive",
          company: "Quillpay",
          dates: "Aug 2025 – Present",
          length: "1 yr 3 mos",
          location: "New York, US",
          description: "Mid-market and enterprise fintech accounts.",
        },
        {
          title: "Account Executive",
          company: "Tallyfin",
          dates: "Mar 2023 – Jul 2025",
          length: "2 yrs 5 mos",
          location: "New York, US",
          description: "Mid-market fintech accounts since 2023.",
        },
      ],
      education: [
        {
          school: "Rutgers University",
          degree: "BS Business Administration",
          years: "2015 – 2019",
        },
      ],
      skills: ["Fintech sales", "Enterprise sales", "HubSpot"],
      checks: [
        {
          reading: "met",
          mustHave: "2+ years closing mid-market SaaS deals",
          evidence: "Mid-market and enterprise fintech accounts since 2023",
        },
        {
          reading: "unclear",
          mustHave: "Has carried a quota above $600k",
          evidence: null,
        },
      ],
      stillToCheck: "Quota size",
      openness: { score: 60, signals: "layoffs, headcount shrinking" },
    },
  ],
  personas: [
    {
      id: "p1",
      company: "Ledgerline",
      version: 1,
      titles: ["Account Executive", "Senior Account Executive"],
      employment: "current",
      experience: { minYears: 2, maxYears: 6 },
      minTenureMonths: 12,
      locations: ["New York"],
      education: "any",
      rationale: "Mid-market AEs at a shrinking fintech.",
      origin: { kind: "agent", cycle: 1, roleBrainVersion: null },
    },
    {
      id: "p2",
      company: "Quillpay",
      version: 1,
      titles: ["Account Executive", "Mid-market Account Executive"],
      employment: "currentOrFormer",
      experience: { minYears: 2, maxYears: 6 },
      minTenureMonths: 12,
      locations: ["New York", "remote US"],
      education: "any",
      rationale: "Layoffs across go-to-market teams.",
      origin: { kind: "agent", cycle: 1, roleBrainVersion: null },
    },
  ],
  targets: [
    {
      id: "t1",
      rank: 1,
      company: "Ledgerline",
      source: "market",
      reason: "Shrinking sales team",
      status: "searching",
      approved: 2,
      rejected: 1,
      pinned: false,
    },
    {
      id: "t2",
      rank: 2,
      company: "Quillpay",
      source: "market",
      reason: "Layoffs across go-to-market",
      status: "searching",
      approved: 1,
      rejected: 2,
      pinned: false,
    },
    {
      id: "t3",
      rank: 3,
      company: "Juniper Health",
      source: "recommended",
      reason: "Sells to a similar buyer",
      status: "queued",
      approved: null,
      rejected: null,
      pinned: false,
    },
  ],
  cycles: [
    {
      number: 1,
      trigger: "switchOn",
      status: "reviewing",
      companies: 3,
      profiles: 142,
      verdicts: { strong: 5, maybe: 4, no: 22 },
      costUsd: 27.6,
      startedOn: { year: 2026, month: 11, day: 24 },
    },
  ],
  learnings: [],
  suggestion: null,
  exclusions: [
    {
      id: "x1",
      company: "Northwind",
      kind: "client",
      note: "Never source from the client",
    },
  ],
};

const headOfDesign: SampleRoleSourcing = {
  roleId: "hod",
  enabled: true,
  pause: { reason: "targets_exhausted" },
  monthlyCapUsd: 500,
  weeklyApprovalTarget: 6,
  approvedThisWeek: 2,
  spendThisMonthUsd: 61,
  unavailableViews: ["cycles", "personas"],
  queue: [
    {
      id: "h1",
      name: "Jonas Weber",
      headline: "Senior Product Designer at Tessellate",
      title: "Senior Product Designer",
      company: "Tessellate",
      personaCompany: "Tessellate",
      location: "Berlin, DE",
      tenure: "3 yrs",
      verdict: "secondLook",
      linkedinUrl: linkedinUrl("jonas-weber"),
      about: "Product designer focused on complex B2B workflows.",
      experience: [
        {
          title: "Senior Product Designer",
          company: "Tessellate",
          dates: "Nov 2023 – Present",
          length: "3 yrs",
          location: "Berlin, DE",
          description: "Shipped Tessellate's workflow builder.",
        },
        {
          title: "Product Designer",
          company: "Kolibri Logistics",
          dates: "Apr 2020 – Oct 2023",
          length: "3 yrs 7 mos",
          location: "Berlin, DE",
          description: "Design for a logistics SaaS product.",
        },
      ],
      education: [
        {
          school: "Berlin University of the Arts",
          degree: "BA Communication Design",
          years: "2015 – 2019",
        },
      ],
      skills: ["Product design", "Design systems", "Figma", "User research"],
      checks: [
        {
          reading: "notMet",
          mustHave: "Has led a design team of 3 or more",
          evidence: null,
        },
        {
          reading: "met",
          mustHave: "Portfolio of shipped B2B product work",
          evidence: "Shipped Tessellate's workflow builder",
        },
      ],
      stillToCheck: secondLookNote,
      openness: { score: 20, signals: "leadership exits" },
    },
  ],
  personas: [
    {
      id: "p1",
      company: "Tessellate",
      version: 1,
      titles: ["Design Lead", "Head of Design", "Principal Designer"],
      employment: "currentOrFormer",
      experience: { minYears: 6, maxYears: 12 },
      minTenureMonths: 18,
      locations: ["Berlin", "remote EU"],
      education: "any",
      rationale: "Leads a design team at a design-led startup.",
      origin: { kind: "agent", cycle: 1, roleBrainVersion: null },
    },
  ],
  targets: [
    {
      id: "t1",
      rank: 1,
      company: "Tessellate",
      source: "recommended",
      reason: "Design-led developer tools company",
      status: "exhausted",
      approved: 3,
      rejected: 4,
      pinned: false,
    },
    {
      id: "t2",
      rank: 2,
      company: "Otterly",
      source: "recommended",
      reason: "Strong product design team",
      status: "exhausted",
      approved: 1,
      rejected: 5,
      pinned: false,
    },
  ],
  cycles: [
    {
      number: 2,
      trigger: "threshold",
      status: "completed",
      companies: 2,
      profiles: 91,
      verdicts: { strong: 3, maybe: 4, no: 20 },
      costUsd: 18.4,
      startedOn: { year: 2026, month: 11, day: 14 },
    },
    {
      number: 1,
      trigger: "switchOn",
      status: "completed",
      companies: 2,
      profiles: 88,
      verdicts: { strong: 2, maybe: 5, no: 19 },
      costUsd: 17.9,
      startedOn: { year: 2026, month: 11, day: 6 },
    },
  ],
  learnings: [
    {
      id: "l1",
      text: "Candidates without people-management experience are rejected",
      decisions: 6,
      author: { kind: "agent" },
    },
    {
      id: "l2",
      text: "Portfolio links that show only visual work are usually rejected",
      decisions: 3,
      author: { kind: "agent" },
    },
  ],
  suggestion: null,
  exclusions: [
    {
      id: "x1",
      company: "Lumen",
      kind: "client",
      note: "Never source from the client",
    },
  ],
};

export const sampleSourcingByRole: Readonly<
  Record<SampleRoleId, SampleRoleSourcing>
> = {
  fe: founding,
  pe: product,
  ae: accountExecutive,
  hod: headOfDesign,
};
