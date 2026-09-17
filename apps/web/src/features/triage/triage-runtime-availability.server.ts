import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";

/**
 * The Triage gates as the web runtime reads them: `TRIAGE_INBOX_ENABLED` opens
 * the tab, badge and Server Actions, and `TRIAGE_CLASSIFIER_ENABLED` is passed
 * to Classify again because the database cannot read it. Each is exact `"1"`,
 * and unreadable configuration keeps it closed.
 */
export function triageInboxEnabled(): boolean {
  try {
    return loadWebServerConfig().triageInboxEnabled;
  } catch {
    return false;
  }
}

export function triageClassifierEnabled(): boolean {
  try {
    return loadWebServerConfig().triageClassifierEnabled;
  } catch {
    return false;
  }
}
