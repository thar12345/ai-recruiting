import { createHash } from "node:crypto";

import type { SendingDayAuthorizationRequest } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import type { SendingDayAuthorizationDatabaseStore } from "@provena/database";

/** Bind the running worker's credential privately, without changing the shared
 * database handle or allowing event payloads to choose their own authority.
 * SQL reloads the exact connection's unexpired authorization on every load;
 * activation still requires its separate, fenced pre-effect admission. */
export function bindSendingDayReleaseAuthority(
  store: SendingDayAuthorizationDatabaseStore,
  config: Pick<
    WorkflowsConfig,
    | "instantlyApiKey"
    | "instantlyProviderExecutionEnabled"
    | "sendingReleaseEnabled"
  >,
): SendingDayAuthorizationDatabaseStore {
  const credential = config.instantlyApiKey;
  if (
    !config.instantlyProviderExecutionEnabled ||
    !config.sendingReleaseEnabled ||
    credential === undefined
  )
    return store;

  const digest = `sha256:${createHash("sha256").update(credential, "utf8").digest("hex")}`;
  return Object.freeze({
    ...store,
    loadNextSendingDayControl: (request: SendingDayAuthorizationRequest) =>
      store.loadNextSendingDayControl(request, digest),
  });
}
