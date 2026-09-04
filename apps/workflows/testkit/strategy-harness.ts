import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";

import type {
  OperatorAlertPort,
  OutboxDispatchPort,
  OutboxEventPublisherPort,
  StrategyGenerationStore,
  StrategyRecoveryStore,
} from "@provena/application";
import {
  createStrategyGeneratorFake,
  type StrategyGeneratorFakeOptions,
} from "@provena/testkit";

import { createA4StrategyOutboxDispatcher } from "../src/inngest/a4-strategy-outbox-dispatcher";
import { createGenerateStrategy } from "../src/inngest/generate-strategy";

/** Explicit test-only composition; production always injects the unavailable port. */
export function createStrategyTestHarness(
  database: StrategyGenerationStore &
    StrategyRecoveryStore &
    OutboxDispatchPort &
    OperatorAlertPort,
  options: Readonly<{
    claimToken: string;
    generator?: StrategyGeneratorFakeOptions;
    now: Date;
    publisher: OutboxEventPublisherPort;
    workflowRunId: string;
  }>,
) {
  const inngest = new Inngest({ id: "strategy-test-harness", isDev: true });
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
    strategyGenerator,
  });
}
