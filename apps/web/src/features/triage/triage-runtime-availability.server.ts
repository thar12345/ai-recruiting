import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";

/**
 * The Triage gates as the web runtime reads them: `TRIAGE_INBOX_ENABLED` opens
 * the tab, badge and Server Actions, and `TRIAGE_CLASSIFIER_ENABLED` is passed
 * to Classify again because the database cannot read it, and
 * `TRIAGE_REPLY_SEND_ENABLED` offers Reply and is passed to the send command
 * for the same reason. Each is exact `"1"`, and unreadable configuration keeps
 * it closed.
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

export function triageReplySendEnabled(): boolean {
  try {
    return loadWebServerConfig().triageReplySendEnabled;
  } catch {
    return false;
  }
}

/**
 * `HEYREACH_MANUAL_REPLY_ENABLED` (PRO-619): offers the LinkedIn composer and
 * is passed to the request command, independent of the inbox and controls
 * gates. Even open, the database's authority check still refuses dispatch.
 */
export function linkedInManualReplyEnabled(): boolean {
  try {
    return loadWebServerConfig().heyReachManualReplyEnabled;
  } catch {
    return false;
  }
}
