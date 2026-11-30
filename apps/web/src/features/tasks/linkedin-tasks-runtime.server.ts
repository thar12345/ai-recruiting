import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";

/**
 * LinkedIn sender Tasks open when the HeyReach key and workspace are
 * configured: the same read-only condition under which the worker observes
 * sender health (`apps/workflows/src/lib/heyreach-account-health.ts`), so a
 * disconnect can only be recorded where it can also be shown. It is not a
 * sending gate and opens nothing else. Unreadable configuration keeps it
 * closed.
 */
export function linkedInTasksEnabled(): boolean {
  try {
    const config = loadWebServerConfig();
    return (
      config.heyReachApiKey !== undefined &&
      config.heyReachWorkspaceId !== undefined
    );
  } catch {
    return false;
  }
}
