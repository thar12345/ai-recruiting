/**
 * Static sample data for the chat-driven Sourcing preview. Nothing here is
 * persisted or produced by an agent; the names, companies and profile
 * addresses are synthetic.
 */

export type SourcingFilterGroup =
  | "currentTitle"
  | "pastCompany"
  | "location"
  | "companyHeadcount"
  | "experience"
  | "currentCompany";

export type SourcingFilter = {
  id: string;
  group: SourcingFilterGroup;
  value: string;
  mode: "include" | "exclude";
};

export type SourcingRankingWeight = "high" | "medium" | "low";

export type SourcingRankingCriterion = {
  id: string;
  criterion: string;
  weight: SourcingRankingWeight;
};

export type SourcingCandidate = {
  id: string;
  name: string;
  linkedinUrl: string;
  title: string;
  location: string;
  company: string;
  education: string;
  trajectory: string;
  trajectoryDetail: string;
  tenureYears: number;
  tenureMonths: number;
};

export const SOURCING_FILTER_GROUPS: readonly SourcingFilterGroup[] = [
  "currentTitle",
  "pastCompany",
  "location",
  "companyHeadcount",
  "experience",
  "currentCompany",
];

export const SAMPLE_FILTERS: readonly SourcingFilter[] = [
  {
    id: "title-founding-ae",
    group: "currentTitle",
    value: "Founding Account Executive",
    mode: "include",
  },
  {
    id: "title-ae",
    group: "currentTitle",
    value: "Account Executive",
    mode: "include",
  },
  {
    id: "title-first-sales-hire",
    group: "currentTitle",
    value: "First Sales Hire",
    mode: "include",
  },
  { id: "title-sdr", group: "currentTitle", value: "SDR", mode: "exclude" },
  { id: "title-bdr", group: "currentTitle", value: "BDR", mode: "exclude" },
  { id: "past-ramp", group: "pastCompany", value: "Ramp", mode: "include" },
  {
    id: "location-nyc",
    group: "location",
    value: "New York City Metropolitan Area",
    mode: "include",
  },
  {
    id: "headcount-1-50",
    group: "companyHeadcount",
    value: "1–50 employees",
    mode: "include",
  },
  {
    id: "experience-3-10",
    group: "experience",
    value: "3–10 years in sales",
    mode: "include",
  },
  {
    id: "current-ramp",
    group: "currentCompany",
    value: "Ramp",
    mode: "exclude",
  },
];

export const SAMPLE_RANKING: readonly SourcingRankingCriterion[] = [
  {
    id: "founding-seller",
    criterion:
      "Was one of the first five sellers at a seed or Series A startup",
    weight: "high",
  },
  {
    id: "ramp-tenure",
    criterion: "Spent at least 18 months at Ramp in a closing role",
    weight: "high",
  },
  {
    id: "finance-buyers",
    criterion: "Sold to finance teams such as CFOs and controllers",
    weight: "medium",
  },
  {
    id: "promotion",
    criterion: "Promoted within two years at any company",
    weight: "medium",
  },
  {
    id: "commute",
    criterion: "Lives in Manhattan or Brooklyn",
    weight: "low",
  },
];

export const SAMPLE_RUN_SIZES = [100, 200, 300, 400, 500] as const;

export type SourcingRunSize = (typeof SAMPLE_RUN_SIZES)[number];

export const SAMPLE_CANDIDATES: readonly SourcingCandidate[] = [
  {
    id: "c01",
    name: "Avery Lindqvist",
    linkedinUrl: "https://www.linkedin.com/in/sample-avery-lindqvist",
    title: "Founding Account Executive",
    location: "Brooklyn, NY",
    company: "Ledgerline",
    education: "NYU · BS Economics",
    trajectory: "SDR → AE → Founding AE",
    trajectoryDetail: "3 promotions in 5 yrs",
    tenureYears: 1,
    tenureMonths: 8,
  },
  {
    id: "c02",
    name: "Jordan Okafor",
    linkedinUrl: "https://www.linkedin.com/in/sample-jordan-okafor",
    title: "Founding Account Executive",
    location: "New York, NY",
    company: "Tallyroom",
    education: "Cornell · BA Government",
    trajectory: "AE → Sr AE → Founding AE",
    trajectoryDetail: "2 promotions in 4 yrs",
    tenureYears: 2,
    tenureMonths: 1,
  },
  {
    id: "c03",
    name: "Priya Raman",
    linkedinUrl: "https://www.linkedin.com/in/sample-priya-raman",
    title: "Account Executive",
    location: "New York, NY",
    company: "Cashloop",
    education: "Columbia · BA Economics",
    trajectory: "SDR → Mid-Market AE → AE",
    trajectoryDetail: "2 promotions in 3 yrs",
    tenureYears: 1,
    tenureMonths: 2,
  },
  {
    id: "c04",
    name: "Marcus Bellamy",
    linkedinUrl: "https://www.linkedin.com/in/sample-marcus-bellamy",
    title: "First Sales Hire",
    location: "Jersey City, NJ",
    company: "Spendwise",
    education: "Rutgers · BS Finance",
    trajectory: "BDR → AE → First Sales Hire",
    trajectoryDetail: "2 promotions in 6 yrs",
    tenureYears: 0,
    tenureMonths: 11,
  },
  {
    id: "c05",
    name: "Hannah Cho",
    linkedinUrl: "https://www.linkedin.com/in/sample-hannah-cho",
    title: "Founding Account Executive",
    location: "New York, NY",
    company: "Northwind Pay",
    education: "UPenn · BA Communications",
    trajectory: "AE → Founding AE",
    trajectoryDetail: "1 promotion in 4 yrs",
    tenureYears: 1,
    tenureMonths: 5,
  },
  {
    id: "c06",
    name: "Diego Serrano",
    linkedinUrl: "https://www.linkedin.com/in/sample-diego-serrano",
    title: "Account Executive",
    location: "Hoboken, NJ",
    company: "Clearbooks",
    education: "Boston College · BS Marketing",
    trajectory: "SDR → AE",
    trajectoryDetail: "1 promotion in 3 yrs",
    tenureYears: 2,
    tenureMonths: 6,
  },
  {
    id: "c07",
    name: "Nora Whitfield",
    linkedinUrl: "https://www.linkedin.com/in/sample-nora-whitfield",
    title: "Founding Account Executive",
    location: "Brooklyn, NY",
    company: "Parcel Treasury",
    education: "Georgetown · BS Business",
    trajectory: "SDR → AE → Sr AE → Founding AE",
    trajectoryDetail: "3 promotions in 7 yrs",
    tenureYears: 0,
    tenureMonths: 7,
  },
  {
    id: "c08",
    name: "Samuel Adeyemi",
    linkedinUrl: "https://www.linkedin.com/in/sample-samuel-adeyemi",
    title: "Account Executive",
    location: "New York, NY",
    company: "Receiptly",
    education: "Fordham · BS Finance",
    trajectory: "SDR → AE",
    trajectoryDetail: "1 promotion in 2 yrs",
    tenureYears: 1,
    tenureMonths: 0,
  },
  {
    id: "c09",
    name: "Claire Duval",
    linkedinUrl: "https://www.linkedin.com/in/sample-claire-duval",
    title: "First Sales Hire",
    location: "New York, NY",
    company: "Auditflow",
    education: "Duke · BA Public Policy",
    trajectory: "AE → Enterprise AE → First Sales Hire",
    trajectoryDetail: "2 promotions in 5 yrs",
    tenureYears: 1,
    tenureMonths: 3,
  },
  {
    id: "c10",
    name: "Ethan Mori",
    linkedinUrl: "https://www.linkedin.com/in/sample-ethan-mori",
    title: "Account Executive",
    location: "Brooklyn, NY",
    company: "Vaultline",
    education: "Binghamton · BS Accounting",
    trajectory: "BDR → AE",
    trajectoryDetail: "1 promotion in 4 yrs",
    tenureYears: 3,
    tenureMonths: 2,
  },
];
