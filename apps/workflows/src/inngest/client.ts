import type { WorkflowsConfig } from "@provena/config/workflows";
import { Inngest } from "inngest";

import { workflowsLogger } from "../observability";
import { WorkflowObservabilityMiddleware } from "./observability-middleware";

export function createInngestClient(config: WorkflowsConfig): Inngest {
  return new Inngest({
    id: "provena-workflows",
    appVersion: config.appVersion,
    eventKey: config.inngestEventKey,
    signingKey: config.inngestSigningKey,
    ...(config.inngestSigningKeyFallback === undefined
      ? {}
      : { signingKeyFallback: config.inngestSigningKeyFallback }),
    isDev: config.inngestDev,
    ...(config.inngestBaseUrl === undefined
      ? {}
      : { baseUrl: config.inngestBaseUrl }),
    checkpointing: { maxRuntime: "240s" },
    logger: workflowsLogger,
    middleware: [WorkflowObservabilityMiddleware],
  });
}
