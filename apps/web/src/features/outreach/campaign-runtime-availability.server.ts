import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";

/**
 * The public campaign controls are a separate admission boundary from the
 * workers that execute their durable intent. Both deployables must receive the
 * exact same reviewed release decision; malformed or unreadable web
 * configuration keeps the controls closed.
 */
export function campaignReleaseRuntimeAvailable(): boolean {
  try {
    return loadWebServerConfig().sendingReleaseEnabled;
  } catch {
    return false;
  }
}
