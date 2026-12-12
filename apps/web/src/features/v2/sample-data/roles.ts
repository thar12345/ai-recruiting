import { day } from "./candidates";
import {
  sampleCompanies,
  type SampleCompanyId,
  type SampleRoleId,
} from "./shared";

export type RoleStage =
  | { kind: "sourcing" | "outreach"; round: number }
  | { kind: "interviewing" }
  | { kind: "paused" };

export type RoleOutreach =
  | { kind: "sending"; contacted: number; replied: number }
  | { kind: "templateAwaitingApproval" };

export type ActiveRole = {
  id: string;
  title: string;
  companyId: SampleCompanyId;
  roleId: SampleRoleId;
  stage: RoleStage;
  readyPool: { count: number; target: number };
  outreach: RoleOutreach;
  withClient: {
    pending: number;
    businessDays: number | null;
    overdue: boolean;
  };
  cpl: "account" | null;
};

export type DraftMissingItem =
  "salaryBand" | "hiringManager" | "jobDescription" | "schedulingLink";

export type DraftRole = {
  id: string;
  title: string;
  /** Null when the Draft came with a company that is not a sample company. */
  companyId: SampleCompanyId | null;
  companyName: string;
  setup: "roleBrainBuilding" | "awaitingJobDescription";
  missing: readonly DraftMissingItem[];
  cpl: "account" | null;
};

export type ArchivedRole = {
  id: string;
  title: string;
  companyId: SampleCompanyId;
  outcome: "hired" | "cancelled";
  /** The detail's free-text "Closed" value; `closedAt` is the same day as an ISO date. */
  closedOn: string;
  closedAt: string;
  cpl: "account";
};

export const sampleActiveRoles: readonly ActiveRole[] = [
  {
    id: "active-fe",
    title: "Founding Engineer",
    companyId: "string",
    roleId: "fe",
    stage: { kind: "sourcing", round: 3 },
    readyPool: { count: 14, target: 20 },
    outreach: { kind: "sending", contacted: 33, replied: 9 },
    withClient: { pending: 3, businessDays: 4, overdue: true },
    cpl: "account",
  },
  {
    id: "active-pe",
    title: "Product Engineer",
    companyId: "string",
    roleId: "pe",
    stage: { kind: "paused" },
    readyPool: { count: 9, target: 20 },
    outreach: { kind: "sending", contacted: 12, replied: 3 },
    withClient: { pending: 0, businessDays: null, overdue: false },
    cpl: null,
  },
  {
    id: "active-ae",
    title: "Senior Account Executive",
    companyId: "northwind",
    roleId: "ae",
    stage: { kind: "outreach", round: 1 },
    readyPool: { count: 6, target: 20 },
    outreach: { kind: "templateAwaitingApproval" },
    withClient: { pending: 0, businessDays: null, overdue: false },
    cpl: "account",
  },
  {
    id: "active-hod",
    title: "Head of Design",
    companyId: "lumen",
    roleId: "hod",
    stage: { kind: "interviewing" },
    readyPool: { count: 20, target: 20 },
    outreach: { kind: "sending", contacted: 41, replied: 11 },
    withClient: { pending: 1, businessDays: 1, overdue: false },
    cpl: "account",
  },
];

export const sampleDraftRoles: readonly DraftRole[] = [
  {
    id: "draft-growth-marketer",
    title: "Growth Marketer",
    companyId: "northwind",
    companyName: "Northwind",
    setup: "roleBrainBuilding",
    missing: ["salaryBand", "hiringManager"],
    cpl: "account",
  },
];

export const sampleArchivedRoles: readonly ArchivedRole[] = [
  {
    id: "archived-staff-engineer",
    title: "Staff Engineer",
    companyId: "lumen",
    outcome: "hired",
    closedOn: "12 Oct 2026",
    closedAt: day(2026, 10, 12),
    cpl: "account",
  },
  {
    id: "archived-brand-designer",
    title: "Brand Designer",
    companyId: "string",
    outcome: "cancelled",
    closedOn: "28 Sep 2026",
    closedAt: day(2026, 9, 28),
    cpl: "account",
  },
];

/**
 * Hiring-manager emails that make the simulated New role request fail, so the
 * server-error banners can be seen without a backend.
 */
export const sampleNewRoleFailureEmails = {
  "inactive@example.com": "companyInactive",
  "conflict@example.com": "idempotencyConflict",
  "unavailable@example.com": "unavailable",
} as const;

export type NewRoleFailure =
  (typeof sampleNewRoleFailureEmails)[keyof typeof sampleNewRoleFailureEmails];

export function sampleCompanyName(companyId: SampleCompanyId): string {
  return (
    sampleCompanies.find((company) => company.id === companyId)?.name ??
    companyId
  );
}
