import { Inngest } from "inngest";

import type {
  CompanyBrainGenerationPort,
  CompanyBrainOutboxDispatchPort,
  OperatorAlertPort,
  OutboxEventPublisherPort,
} from "@provena/application";
import {
  FakeCompanyBrainResearch,
  type CompanyBrainFakeScenario,
} from "@provena/testkit";

import { createCompanyBrainOutboxDispatcher } from "../src/inngest/company-brain-outbox-dispatcher";
import { createGenerateCompanyBrain } from "../src/inngest/generate-company-brain";

export function createCompanyBrainTestHarness(
  database: CompanyBrainGenerationPort &
    CompanyBrainOutboxDispatchPort &
    OperatorAlertPort,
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
    generator: createGenerateCompanyBrain(inngest, database, research, {
      claimToken: () => options.claimToken,
    }),
    research,
  });
}
