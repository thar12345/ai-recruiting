import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import {
  createHeyReachLogin,
  unavailableHeyReachLogin,
} from "@provena/integrations/heyreach/connection";
import type { HeyReachLoginPort } from "@provena/application";

export function heyReachConnectionAdapter(
  providerWorkspaceId: string,
  positiveMutation: boolean,
): HeyReachLoginPort {
  const config = loadWebServerConfig();
  if (
    !config.heyReachApiKey ||
    !config.heyReachWorkspaceId ||
    config.heyReachWorkspaceId !== providerWorkspaceId ||
    (positiveMutation && !config.heyReachConnectionEnabled)
  )
    return unavailableHeyReachLogin;
  return createHeyReachLogin({
    apiKey: config.heyReachApiKey,
    fetchApi: fetch,
  });
}
