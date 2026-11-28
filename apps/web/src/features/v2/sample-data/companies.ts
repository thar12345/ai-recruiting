import { sampleCompanies, sampleRoles, type SampleCompanyId } from "./shared";

export type SampleFundingRound = "pre_seed" | "seed" | "series_a" | "series_b";

export type SampleConnector =
  | Readonly<{ state: "connected"; kind: "claude" | "chatgpt" }>
  | Readonly<{ state: "inactive"; kind: "claude" | "chatgpt" }>
  | Readonly<{ state: "invited" }>
  | Readonly<{ state: "none" }>;

export type SampleCompanyCard = Readonly<{
  key: string;
  /** Null for a company created in this browser session: it has no Sourcing screen to open. */
  companyId: SampleCompanyId | null;
  name: string;
  domain: string | null;
  logoSrc: string | null;
  setup: "active" | "settingUp";
  connector: SampleConnector;
  brain: Readonly<{ version: number; updatedDaysAgo: number }> | null;
  slackChannel: string | null;
  size: Readonly<{ headcount: number; round: SampleFundingRound }> | null;
}>;

type SampleCardDetails = Omit<
  SampleCompanyCard,
  "key" | "companyId" | "name" | "domain" | "logoSrc"
>;

const cardDetails: Readonly<Record<SampleCompanyId, SampleCardDetails>> = {
  string: {
    setup: "active",
    connector: { state: "connected", kind: "claude" },
    brain: { version: 4, updatedDaysAgo: 2 },
    slackChannel: "#provena-string",
    size: { headcount: 42, round: "seed" },
  },
  northwind: {
    setup: "active",
    connector: { state: "connected", kind: "chatgpt" },
    brain: { version: 2, updatedDaysAgo: 0 },
    slackChannel: "#provena-northwind",
    size: { headcount: 130, round: "series_b" },
  },
  lumen: {
    setup: "active",
    connector: { state: "inactive", kind: "claude" },
    brain: { version: 6, updatedDaysAgo: 7 },
    slackChannel: "#provena-lumen",
    size: { headcount: 75, round: "series_a" },
  },
  harbor: {
    setup: "settingUp",
    connector: { state: "invited" },
    brain: null,
    slackChannel: null,
    size: null,
  },
};

/** One card per sample company. Names and domains come from the shared records. */
export const sampleCompanyCards: readonly SampleCompanyCard[] =
  sampleCompanies.map((company) => ({
    key: company.id,
    companyId: company.id,
    name: company.name,
    domain: company.domain,
    logoSrc: null,
    ...cardDetails[company.id],
  }));

/** How many sample roles a company has open. */
export function sampleActiveRoleCount(companyId: SampleCompanyId): number {
  return sampleRoles.filter((role) => role.companyId === companyId).length;
}

export type SampleCompanyServerFailure =
  "forbidden" | "inactive" | "conflict" | "unavailable";

/**
 * Creating a company whose domain is a key here fails with that outcome, so
 * every server-error message can be reached by typing a reserved domain. A name
 * or domain that matches a visible card fails as a duplicate.
 */
export const sampleCompanyCreationFailures: Readonly<
  Record<string, SampleCompanyServerFailure>
> = {
  "forbidden.example": "forbidden",
  "inactive.example": "inactive",
  "conflict.example": "conflict",
  "unavailable.example": "unavailable",
};
