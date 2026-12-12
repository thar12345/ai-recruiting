import { eventType, type Inngest } from "inngest";

import {
  createCompanyOutcomeStats,
  rankRoleTargetCompanies,
  type MarketCompanyAsOfWorkerPort,
  type MarketOpennessWorkerPort,
  type OutcomeStatsWorkerPort,
  type RoleTalentStudyWorkerPort,
  type RoleTargetWorkerPort,
  type TalentRoleBriefSource,
} from "@provena/application";
import {
  roleTargetRankingRequestedEnvelopeSchema,
  roleTargetRankingRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";

export interface RankRoleTargetCompaniesDependencies {
  readonly now: () => Date;
}

const productionDependencies: RankRoleTargetCompaniesDependencies =
  Object.freeze({ now: () => new Date() });

export const roleTargetRankingRequestedEvent = eventType(
  roleTargetRankingRequestedEventName,
  { schema: roleTargetRankingRequestedEnvelopeSchema, version: "1" },
);

type RankingStore = Pick<
  RoleTargetWorkerPort,
  | "loadRoleTargetRankingState"
  | "publishRoleTargetRecommendations"
  | "readRoleTargetCandidates"
> &
  Pick<RoleTalentStudyWorkerPort, "loadRoleTalentStudy"> &
  Pick<OutcomeStatsWorkerPort, "loadCompanyOutcomesForRole"> &
  TalentRoleBriefSource &
  MarketOpennessWorkerPort &
  MarketCompanyAsOfWorkerPort;

/**
 * PRO-762. Rebuilds the ranked list of target companies for one Role: the companies the brief names, the
 * role study's feeders and the open companies of the client's industry, each scored on the parts it has and
 * given its reasons, by rules and not by a model. It reads stored rows only, calls no provider and spends
 * nothing, so it runs without `TALENT_INTELLIGENCE_ENABLED`.
 *
 * It is debounced per Role: a study that completes, peers that become tracked and the hourly sweep arrive
 * together, and one rebuild covers them. A request is a durable row and the run settles every request it read,
 * so an event that Inngest merged, delayed or lost is never a lost request, and a run that fails leaves its
 * requests pending for the sweep to ask again after sixty minutes. One run at a time per Role keeps two
 * publishes of one Role from overlapping; the database's lock and its numbering are the backstop. Retries are
 * 3: the run is idempotent, and a retry reads the same pending requests.
 *
 * The run is one step because it reads the Role's figures and publishes them together, and a step's output is
 * a count: no company name or figure is in it.
 */
export function createRankRoleTargetCompanies(
  inngest: Inngest,
  database: RankingStore,
  dependencies: RankRoleTargetCompaniesDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: [{ key: "event.data.roleId", limit: 1 }],
      debounce: { key: "event.data.roleId", period: "2m", timeout: "10m" },
      id: "rank-role-target-companies-v1",
      name: "Rank target companies for a role",
      retries: 3,
      triggers: [roleTargetRankingRequestedEvent],
    },
    async ({ event, step }) => {
      const roleId = event.data.roleId;
      const correlationId = event.data.correlationId;
      return step.run("rank-role-target-companies", async () => {
        const result = await rankRoleTargetCompanies(
          {
            doors: database,
            now: dependencies.now,
            outcomeStats: createCompanyOutcomeStats(database),
          },
          { correlationId, roleId },
        );
        workflowsLogger.info(
          {
            candidates: result.counts.candidates,
            entries: result.counts.entries,
            excluded: result.counts.excluded,
            follow_up_requested: result.followUpRequested,
            outcome: result.outcome,
            role_id: roleId,
            set_number: result.setNumber,
            settled: result.settledCount,
            unavailable_for_all: result.counts.unavailableForAll,
          },
          "role_target_ranking_step",
        );
        return result;
      });
    },
  );
}
