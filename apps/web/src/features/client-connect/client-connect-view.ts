/** What the client sees. It holds no token, contact email, invitation id or Company id. */
export type PublicClientConnectView = Readonly<{
  invitedByName: string;
  companyName: string;
  contactName: string | null;
  expiresAt: string;
  connectorUrl: string;
}>;

export type PublicClientConnectData =
  | Readonly<{ status: "ready"; view: PublicClientConnectView }>
  | Readonly<{ status: "unavailable" }>;
