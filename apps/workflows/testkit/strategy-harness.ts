import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";

import type {
  OperatorAlertPort,
  OutboxDispatchPort,
  OutboxEventPublisherPort,
  StrategyAgentStore,
  StrategyGenerationStore,
  StrategyRecoveryStore,
} from "@provena/application";
import {
  createStrategyAgentFake,
  createStrategyGeneratorFake,
  type StrategyAgentFakeOptions,
  type StrategyGeneratorFakeOptions,
} from "@provena/testkit";

import { createA4StrategyOutboxDispatcher } from "../src/inngest/a4-strategy-outbox-dispatcher";
import { createGenerateStrategy } from "../src/inngest/generate-strategy";
import { createRespondToStrategyMessage } from "../src/inngest/respond-to-strategy-message";

/** Explicit test-only composition; production never selects these deterministic fakes. */
export function createStrategyTestHarness(
  database: StrategyGenerationStore &
    StrategyAgentStore &
    StrategyRecoveryStore &
    OutboxDispatchPort &
    OperatorAlertPort,
  options: Readonly<{
    claimToken: string;
    agent?: StrategyAgentFakeOptions;
    generator?: StrategyGeneratorFakeOptions;
    now: Date;
    publisher: OutboxEventPublisherPort;
    workflowRunId: string;
  }>,
) {
  const inngest = new Inngest({ id: "strategy-test-harness", isDev: true });
  const strategyAgent = createStrategyAgentFake(options.agent);
  const strategyGenerator = createStrategyGeneratorFake(options.generator);
  const dispatcher = createA4StrategyOutboxDispatcher(inngest, database, {
    claimToken: () => options.claimToken,
    now: () => options.now,
    publisher: options.publisher,
  });
  const generator = createGenerateStrategy(
    inngest,
    database,
    strategyGenerator,
    {
      claimToken: () => options.claimToken,
    },
  );
  const responder = createRespondToStrategyMessage(
    inngest,
    database,
    strategyAgent,
    {
      claimToken: () => options.claimToken,
    },
  );
  return Object.freeze({
    dispatcher,
    dispatcherEngine: new InngestTestEngine({ function: dispatcher }),
    generator,
    generatorEngine: new InngestTestEngine({
      function: generator,
      transformCtx: (context) => ({
        ...mockCtx(context),
        runId: options.workflowRunId,
      }),
    }),
    responder,
    responderEngine: new InngestTestEngine({
      function: responder,
      transformCtx: (context) => ({
        ...mockCtx(context),
        runId: options.workflowRunId,
      }),
    }),
    strategyAgent,
    strategyGenerator,
  });
}
