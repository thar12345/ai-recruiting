import type { ConsentRequesterHosts } from "@provena/domain";

/**
 * What the consent page draws. It holds the handle for the form's hidden field,
 * and nothing else the client's request carried: no redirect URI, no state, no
 * self-reported client name, no hash and no id. The requester is shown by host.
 */
export type ClientConnectConsentView = Readonly<{
  handle: string;
  requester: ConsentRequesterHosts;
  contactEmail: string;
  contactName: string | null;
  companyMode: "existing" | "new";
  companyName: string;
  suggestedDomain: string | null;
  inviterName: string;
}>;

export type ClientConnectConsentData =
  | Readonly<{ status: "ready"; view: ClientConnectConsentView }>
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "invite_required" }>;
