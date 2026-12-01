/** Binds a browser to the private link it opened, for the consent step. It holds
 * the raw link token, the same capability as the URL, so the consent step
 * re-validates it and a cookie for a dead link grants nothing. */
export const clientConnectCookie = "provena_client_connect";

/** The cookie reaches only the connect pages. */
export const clientConnectCookiePath = "/connect/mcp";

export const clientConnectCookieMaxAgeSeconds = 7 * 24 * 60 * 60;
