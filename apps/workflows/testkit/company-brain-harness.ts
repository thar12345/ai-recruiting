import { Inngest } from "inngest";

import type {
  AutonomousSourcingStageWorkerPort,
  CompanyBrainGenerationPort,
  CompanyBrainOutboxDispatchPort,
  OperatorAlertPort,
  OutboxEventPublisherPort,
} from "@provena/application";
import {
  FakeCompanyBrainResearch,
  FakeCompanyGrowth,
  FakeExaCompanySearch,
  type CompanyBrainFakeScenario,
} from "@provena/testkit";

import { createCompanyBrainOutboxDispatcher } from "../src/inngest/company-brain-outbox-dispatcher";
import { createGenerateCompanyBrain } from "../src/inngest/generate-company-brain";

export function createCompanyBrainTestHarness(
  database: CompanyBrainGenerationPort &
    CompanyBrainOutboxDispatchPort &
    OperatorAlertPort &
    Pick<
      AutonomousSourcingStageWorkerPort,
      | "admitAutonomousSourcingStageCrustCall"
      | "beginClientCompanyStageLookup"
      | "recordAutonomousSourcingStageLookup"
    >,
  options: Readonly<{
    claimToken: string;
    now: Date;
    publisher: OutboxEventPublisherPort;
    scenario?: CompanyBrainFakeScenario;
  }>,
) {
  const inngest = new Inngest({
    id: "company-brain-test-harness",
    isDev: true,
  });
  const research = new FakeCompanyBrainResearch(options.scenario);
  return Object.freeze({
    dispatcher: createCompanyBrainOutboxDispatcher(inngest, database, {
      claimToken: () => options.claimToken,
      now: () => options.now,
      publisher: options.publisher,
    }),
    generator: createGenerateCompanyBrain(
      inngest,
      database,
      research,
      {
        admission: {
          admitExaCompanyLookup: async () => ({
            admissionId: options.claimToken,
            outcome: "admitted",
          }),
          recordExaCompanyLookupCooldown: async () => undefined,
        },
        doors: database,
        growth: new FakeCompanyGrowth(),
        lookup: new FakeExaCompanySearch(),
      },
      { claimToken: () => options.claimToken },
    ),
    research,
  });
}
