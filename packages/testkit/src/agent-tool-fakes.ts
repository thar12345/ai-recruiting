import type { AgentToolPorts, ToolContext } from "@provena/agent-tools";
import type {
  RoleIdentity,
  StoredRoleDashboardRow,
  CompanyRoleSnapshot,
} from "@provena/application";
import {
  roleStatusMatchesDashboardFilter,
  type RoleLifecycleStatus,
} from "@provena/domain";

import { testUuid } from "./clock.ts";

export type AgentToolPortMethod = keyof AgentToolPorts;

export type AgentToolFakeScenario =
  "actor_forbidden" | "not_found" | "ok" | "throws";

export type AgentToolFakeCompany = Readonly<{
  companyId: string;
  logoVersion: string | null;
  name: string;
  primaryDomain: string | null;
  slug: string;
}>;

export type AgentToolFakeRole = Readonly<{
  assignee: StoredRoleDashboardRow["assignee"];
  companyId: string;
  createdAt: Date;
  roleId: string;
  setup: RoleIdentity["setup"];
  status: RoleLifecycleStatus;
  title: string;
}>;

export type AgentToolFakeMember = Readonly<{
  displayName: string | null;
  memberId: string;
}>;

export type AgentToolFakeOptions = Readonly<{
  companies?: readonly AgentToolFakeCompany[];
  members?: readonly AgentToolFakeMember[];
  roles?: readonly AgentToolFakeRole[];
  scenarios?: Readonly<
    Partial<Record<AgentToolPortMethod, AgentToolFakeScenario>>
  >;
  /** The message a `throws` scenario raises, so a test can seed it. */
  thrownMessage?: string;
}>;

export const agentToolFakeIds = Object.freeze({
  authUserId: testUuid(9001),
  companyA: testUuid(9101),
  companyB: testUuid(9102),
  conversationId: testUuid(9301),
  memberId: testUuid(9002),
  roleA1: testUuid(9201),
  roleA2: testUuid(9202),
  roleB1: testUuid(9203),
  toolCallId: testUuid(9303),
  turnId: testUuid(9302),
});

const defaultSetup: RoleIdentity["setup"] = Object.freeze({
  hiringManagerEmail: "hiring.manager@example.test",
  hiringManagerName: "Synthetic Manager",
  jobDescription: Object.freeze({
    sourceKind: "url" as const,
    sourceUrl: "https://jobs.example.test/synthetic-role",
    versionId: testUuid(9401),
  }),
  schedulingUrl: "https://scheduling.example.test/synthetic",
  slackChannelConfigured: true,
  weeklyApprovalTarget: 5,
});

const createdAt = new Date("2026-11-01T00:00:00.000Z");

const defaultCompanies: readonly AgentToolFakeCompany[] = Object.freeze([
  Object.freeze({
    companyId: agentToolFakeIds.companyA,
    logoVersion: null,
    name: "Northwind Synthetic",
    primaryDomain: "northwind.example.test",
    slug: "northwind-synthetic",
  }),
  Object.freeze({
    companyId: agentToolFakeIds.companyB,
    logoVersion: "3",
    name: "Contoso Synthetic",
    primaryDomain: null,
    slug: "contoso-synthetic",
  }),
]);

const defaultRoles: readonly AgentToolFakeRole[] = Object.freeze([
  Object.freeze({
    assignee: Object.freeze({
      displayName: "Synthetic Owner",
      email: "owner@example.test",
      memberId: agentToolFakeIds.memberId,
    }),
    companyId: agentToolFakeIds.companyA,
    createdAt,
    roleId: agentToolFakeIds.roleA1,
    setup: defaultSetup,
    status: "active" as const,
    title: "Staff Engineer",
  }),
  Object.freeze({
    assignee: null,
    companyId: agentToolFakeIds.companyA,
    createdAt,
    roleId: agentToolFakeIds.roleA2,
    setup: Object.freeze({
      ...defaultSetup,
      hiringManagerEmail: null,
      hiringManagerName: null,
      jobDescription: null,
      schedulingUrl: null,
    }),
    status: "draft" as const,
    title: "Design Lead",
  }),
  Object.freeze({
    assignee: null,
    companyId: agentToolFakeIds.companyB,
    createdAt,
    roleId: agentToolFakeIds.roleB1,
    setup: defaultSetup,
    status: "paused" as const,
    title: "Data Scientist",
  }),
]);

const defaultMembers: readonly AgentToolFakeMember[] = Object.freeze([
  Object.freeze({
    displayName: "Synthetic Owner",
    memberId: agentToolFakeIds.memberId,
  }),
]);

/**
 * The agent tool ports over a few synthetic Members, Companies and Roles. A
 * per-method scenario forces a closed outcome or a thrown error, and `calls`
 * records every port method that ran, so a test can prove none did.
 */
export class FakeAgentToolPorts implements AgentToolPorts {
  readonly calls: AgentToolPortMethod[] = [];
  readonly #companies: readonly AgentToolFakeCompany[];
  readonly #members: readonly AgentToolFakeMember[];
  readonly #roles: readonly AgentToolFakeRole[];
  readonly #scenarios: NonNullable<AgentToolFakeOptions["scenarios"]>;
  readonly #thrownMessage: string;

  constructor(options: AgentToolFakeOptions = {}) {
    this.#companies = options.companies ?? defaultCompanies;
    this.#members = options.members ?? defaultMembers;
    this.#roles = options.roles ?? defaultRoles;
    this.#scenarios = options.scenarios ?? {};
    this.#thrownMessage = options.thrownMessage ?? "synthetic port failure";
  }

  #enter(method: AgentToolPortMethod): AgentToolFakeScenario {
    this.calls.push(method);
    const scenario = this.#scenarios[method] ?? "ok";
    if (scenario === "throws") throw new Error(this.#thrownMessage);
    return scenario;
  }

  readonly loadActingMember: AgentToolPorts["loadActingMember"] = (actor) => {
    const scenario = this.#enter("loadActingMember");
    const member = this.#members.find(
      (candidate) => candidate.memberId === actor.actorMemberId,
    );
    return Promise.resolve(
      scenario === "ok" && member !== undefined
        ? { member: { ...member }, outcome: "loaded" as const }
        : { outcome: "actor_forbidden" as const },
    );
  };

  readonly searchActiveRoleCompanies: AgentToolPorts["searchActiveRoleCompanies"] =
    (query) => {
      const scenario = this.#enter("searchActiveRoleCompanies");
      if (scenario === "actor_forbidden") {
        return Promise.resolve({ outcome: "actor_forbidden" as const });
      }
      const needle = query.query.toLowerCase();
      return Promise.resolve({
        companies: this.#companies
          .filter((company) => company.name.toLowerCase().includes(needle))
          .sort((left, right) => left.name.localeCompare(right.name))
          .slice(0, query.limit)
          .map((company) => ({ ...company })),
        outcome: "loaded" as const,
      });
    };

  readonly loadCompanyIdentityById: AgentToolPorts["loadCompanyIdentityById"] =
    (query) => {
      const scenario = this.#enter("loadCompanyIdentityById");
      const company = this.#companies.find(
        (candidate) => candidate.companyId === query.companyId.toLowerCase(),
      );
      if (scenario === "actor_forbidden") {
        return Promise.resolve({ outcome: "actor_forbidden" as const });
      }
      return Promise.resolve(
        scenario === "not_found" || company === undefined
          ? { outcome: "not_found" as const }
          : {
              outcome: "loaded" as const,
              value: { ...company, status: "active" as const },
            },
      );
    };

  readonly loadCompanyRoles: AgentToolPorts["loadCompanyRoles"] = (query) => {
    const scenario = this.#enter("loadCompanyRoles");
    if (scenario === "actor_forbidden") {
      return Promise.resolve({ outcome: "actor_forbidden" as const });
    }
    const known = this.#companies.some(
      (company) => company.companyId === query.companyId.toLowerCase(),
    );
    if (scenario === "not_found" || !known) {
      return Promise.resolve({ outcome: "not_found" as const });
    }
    const roles: readonly CompanyRoleSnapshot[] = this.#roles
      .filter((role) => role.companyId === query.companyId.toLowerCase())
      .map((role) => ({
        createdAt: role.createdAt,
        roleId: role.roleId,
        status: role.status,
        title: role.title,
      }));
    return Promise.resolve({ outcome: "loaded" as const, value: roles });
  };

  readonly loadRoleDashboard: AgentToolPorts["loadRoleDashboard"] = (query) => {
    const scenario = this.#enter("loadRoleDashboard");
    if (scenario === "actor_forbidden") {
      return Promise.resolve({ outcome: "actor_forbidden" as const });
    }
    const countFor = (filter: "active" | "archived" | "draft") =>
      this.#roles.filter((role) =>
        roleStatusMatchesDashboardFilter(role.status, filter),
      ).length;
    const rows: readonly StoredRoleDashboardRow[] = this.#roles
      .filter((role) =>
        roleStatusMatchesDashboardFilter(role.status, query.filter),
      )
      .map((role) => {
        const company = this.#companies.find(
          (candidate) => candidate.companyId === role.companyId,
        );
        return {
          assignee: role.assignee,
          company: {
            companyId: role.companyId,
            name: company?.name ?? "Unknown",
            slug: company?.slug ?? "unknown",
          },
          health: {
            approvedThisWeek: 1,
            oldestPendingBusinessDays: null,
            pendingCount: 0,
            totalSubmitted: 4,
            weeklyTarget: role.setup.weeklyApprovalTarget,
          },
          roleId: role.roleId,
          status: role.status,
          title: role.title,
        };
      });
    return Promise.resolve({
      counts: {
        active: countFor("active"),
        archived: countFor("archived"),
        draft: countFor("draft"),
      },
      outcome: "loaded" as const,
      rows,
    });
  };

  readonly loadRoleIdentity: AgentToolPorts["loadRoleIdentity"] = (query) => {
    const scenario = this.#enter("loadRoleIdentity");
    if (scenario === "actor_forbidden") {
      return Promise.resolve({ outcome: "actor_forbidden" as const });
    }
    const role = this.#roles.find(
      (candidate) => candidate.roleId === query.roleId.toLowerCase(),
    );
    const company = this.#companies.find(
      (candidate) => candidate.companyId === role?.companyId,
    );
    if (
      scenario === "not_found" ||
      role === undefined ||
      company === undefined
    ) {
      return Promise.resolve({ outcome: "not_found" as const });
    }
    return Promise.resolve({
      identity: {
        company: {
          companyId: company.companyId,
          name: company.name,
          slug: company.slug,
        },
        roleId: role.roleId,
        setup: role.setup,
        status: role.status,
        title: role.title,
      },
      outcome: "loaded" as const,
    });
  };
}

/** A tool context for the synthetic Member, with a fixed clock and ids. */
export function agentToolContext(
  overrides: Partial<ToolContext> = {},
): ToolContext {
  return Object.freeze({
    actor: Object.freeze({
      actorAuthUserId: agentToolFakeIds.authUserId,
      actorMemberId: agentToolFakeIds.memberId,
    }),
    agent: Object.freeze({
      conversationId: agentToolFakeIds.conversationId,
      toolCallId: agentToolFakeIds.toolCallId,
      turnId: agentToolFakeIds.turnId,
    }),
    correlationId: testUuid(9304),
    idempotencyKey: agentToolFakeIds.toolCallId,
    now: () => new Date("2026-11-13T12:00:00.000Z"),
    ports: new FakeAgentToolPorts(),
    scope: Object.freeze({ companyId: null, roleId: null }),
    ...overrides,
  });
}
