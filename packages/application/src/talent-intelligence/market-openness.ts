/**
 * How open a tracked company is for a role on one team, read from what is stored and never written. A
 * batch of 1 to 500 companies is read for one team through one door, a batch of people through another, and
 * the domain turns each current company into a score and its reasons with the rules of the policy version
 * that scored it. These reads are the only way talent intelligence reads per-team openness: ranking and
 * readiness call them and keep the answer's template keys and values, not prose. The answer by person names
 * a person's employer, so it is personal data and never goes into an event, a step output or a log.
 */

import {
  isTalentFunctionKey,
  marketOpennessBatchMaximum,
  marketOpennessForFunction,
  marketOpennessForPerson,
  type MarketOpennessCompanyInput,
  type MarketOpennessForFunction,
  type MarketOpennessForPerson,
  type MarketOpennessPersonInput,
  type MarketSignalRules,
  type TalentFunctionKey,
} from "@provena/domain";

import type { TalentIntelligenceActor } from "./spend.ts";

type RulesByPolicyVersion = ReadonlyMap<string, MarketSignalRules>;

export type MarketOpennessForFunctionPortResult =
  | Readonly<{
      outcome: "loaded";
      /** The UTC day the doors answered for. */
      asOf: string;
      /** One entry per company asked, in the order asked. */
      companies: readonly MarketOpennessCompanyInput[];
      rulesByPolicyVersion: RulesByPolicyVersion;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export type MarketOpennessForPeoplePortResult =
  | Readonly<{
      outcome: "loaded";
      asOf: string;
      /** One entry per person asked, in the order asked. */
      people: readonly MarketOpennessPersonInput[];
      rulesByPolicyVersion: RulesByPolicyVersion;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export interface MarketOpennessWorkerPort {
  readonly readMarketOpennessForFunction: (
    marketCompanyIds: readonly string[],
    functionKey: TalentFunctionKey | null,
  ) => Promise<MarketOpennessForFunctionPortResult>;
  readonly readMarketOpennessForPeople: (
    personIds: readonly string[],
  ) => Promise<MarketOpennessForPeoplePortResult>;
}

export interface MarketOpennessMemberPort {
  readonly readMarketOpennessForFunctionForMember: (
    actor: TalentIntelligenceActor,
    marketCompanyIds: readonly string[],
    functionKey: TalentFunctionKey | null,
  ) => Promise<
    | MarketOpennessForFunctionPortResult
    | Readonly<{ outcome: "actor_forbidden" }>
  >;
}

export type LoadMarketOpennessForFunctionCommand = Readonly<{
  marketCompanyIds: readonly string[];
  /** Null, like `other`, counts the company-wide signals only. */
  functionKey: TalentFunctionKey | null;
}>;

export type LoadMarketOpennessForPeopleCommand = Readonly<{
  personIds: readonly string[];
}>;

export type LoadMarketOpennessForFunctionResult =
  | Readonly<{
      outcome: "loaded";
      asOf: string;
      /** One answer per company asked, in the order asked. */
      companies: readonly MarketOpennessForFunction[];
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export type LoadMarketOpennessForFunctionForMemberResult =
  | LoadMarketOpennessForFunctionResult
  | Readonly<{ outcome: "actor_forbidden" }>;

export type LoadMarketOpennessForPeopleResult =
  | Readonly<{
      outcome: "loaded";
      asOf: string;
      /** One answer per person asked, in the order asked. */
      people: readonly MarketOpennessForPerson[];
    }>
  | Readonly<{ outcome: "invalid_request" }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * One to the batch maximum, each an id and each once. The database refuses the same, and the adapter
 * refuses an id that is not one, so no call is made for a batch either would refuse.
 */
function isBatchOfDistinctIds(ids: readonly string[]): boolean {
  return (
    ids.length >= 1 &&
    ids.length <= marketOpennessBatchMaximum &&
    ids.every((id) => typeof id === "string" && uuidPattern.test(id)) &&
    new Set(ids.map((id) => id.toLowerCase())).size === ids.length
  );
}

function isFunctionOrNone(functionKey: unknown): boolean {
  return functionKey === null || isTalentFunctionKey(functionKey);
}

function rulesOf(
  company: MarketOpennessCompanyInput,
  rulesByPolicyVersion: RulesByPolicyVersion,
): MarketSignalRules | null {
  if (company.state !== "current") return null;
  const rules = rulesByPolicyVersion.get(company.policyVersionId);
  if (rules === undefined) {
    throw new Error("A current company has no rules for its policy version.");
  }
  return rules;
}

function answerCompanies(
  asked: readonly string[],
  result: Extract<MarketOpennessForFunctionPortResult, { outcome: "loaded" }>,
  functionKey: TalentFunctionKey | null,
): LoadMarketOpennessForFunctionResult {
  if (
    result.companies.length !== asked.length ||
    result.companies.some(
      (company, index) =>
        company.marketCompanyId.toLowerCase() !== asked[index]!.toLowerCase(),
    )
  ) {
    throw new Error("The openness answer is not in the order asked.");
  }
  return {
    asOf: result.asOf,
    companies: result.companies.map((company) =>
      marketOpennessForFunction(
        company,
        rulesOf(company, result.rulesByPolicyVersion),
        functionKey,
      ),
    ),
    outcome: "loaded",
  };
}

/** The worker read by team: for ranking. Answers `invalid_request` without a call for a batch the database would refuse. */
export async function loadMarketOpennessForFunction(
  port: MarketOpennessWorkerPort,
  command: LoadMarketOpennessForFunctionCommand,
): Promise<LoadMarketOpennessForFunctionResult> {
  if (
    !isBatchOfDistinctIds(command.marketCompanyIds) ||
    !isFunctionOrNone(command.functionKey)
  ) {
    return { outcome: "invalid_request" };
  }
  const result = await port.readMarketOpennessForFunction(
    command.marketCompanyIds,
    command.functionKey,
  );
  if (result.outcome !== "loaded") return result;
  return answerCompanies(command.marketCompanyIds, result, command.functionKey);
}

/** The Member read by team, for a screen. The actor is checked by the door before anything is read. */
export async function loadMarketOpennessForFunctionForMember(
  port: MarketOpennessMemberPort,
  actor: TalentIntelligenceActor,
  command: LoadMarketOpennessForFunctionCommand,
): Promise<LoadMarketOpennessForFunctionForMemberResult> {
  if (
    !isBatchOfDistinctIds(command.marketCompanyIds) ||
    !isFunctionOrNone(command.functionKey)
  ) {
    return { outcome: "invalid_request" };
  }
  const result = await port.readMarketOpennessForFunctionForMember(
    actor,
    command.marketCompanyIds,
    command.functionKey,
  );
  if (result.outcome !== "loaded") return result;
  return answerCompanies(command.marketCompanyIds, result, command.functionKey);
}

/** The worker read by person: for readiness. Each person is answered for the function of their current job. */
export async function loadMarketOpennessForPeople(
  port: MarketOpennessWorkerPort,
  command: LoadMarketOpennessForPeopleCommand,
): Promise<LoadMarketOpennessForPeopleResult> {
  if (!isBatchOfDistinctIds(command.personIds)) {
    return { outcome: "invalid_request" };
  }
  const result = await port.readMarketOpennessForPeople(command.personIds);
  if (result.outcome !== "loaded") return result;
  if (
    result.people.length !== command.personIds.length ||
    result.people.some(
      (person, index) =>
        person.personId.toLowerCase() !==
        command.personIds[index]!.toLowerCase(),
    )
  ) {
    throw new Error("The openness answer is not in the order asked.");
  }
  return {
    asOf: result.asOf,
    outcome: "loaded",
    people: result.people.map((person) =>
      marketOpennessForPerson(
        person,
        person.employment === "tracked"
          ? rulesOf(person.company, result.rulesByPolicyVersion)
          : null,
      ),
    ),
  };
}
