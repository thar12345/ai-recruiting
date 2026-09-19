import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";

/**
 * The positive sending controls are a separate admission boundary from the
 * workers that execute their durable intent. Both deployables must receive the
 * exact same reviewed release decision; malformed or unreadable web
 * configuration keeps Launch and Resume closed. A fenced Pause request stays
 * available independently of positive release permission.
 */
export function campaignReleaseRuntimeAvailable(): boolean {
  try {
    return loadWebServerConfig().sendingReleaseEnabled;
  } catch {
    return false;
  }
}
