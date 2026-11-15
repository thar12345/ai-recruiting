import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createInstantlyMailboxOAuth,
  createInstantlyMailboxDisconnect,
} from "@provena/integrations/outreach/instantly";
import { workflowsLogger } from "../observability";

export function createClientMailboxProviders(config: WorkflowsConfig) {
  const options = {
    ...(config.instantlyApiKey === undefined
      ? {}
      : { apiKey: config.instantlyApiKey }),
    executionEnabled:
      config.instantlyProviderExecutionEnabled &&
      config.sendingScopedAcceptance === undefined,
    fetchApi: fetch,
    telemetry: {
      record: (
        event: import("@provena/integrations/outreach/instantly").InstantlyMailboxOAuthTelemetryEvent,
      ) => workflowsLogger.info(event, "client_mailbox_oauth"),
    },
  };
  return {
    available: options.executionEnabled && Boolean(options.apiKey),
    oauth: createInstantlyMailboxOAuth(options),
    disconnect: createInstantlyMailboxDisconnect(options),
  };
}
