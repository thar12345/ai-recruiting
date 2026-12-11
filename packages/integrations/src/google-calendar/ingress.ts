import "server-only";

export {
  googleCalendarAuthorizeUrl,
  googleCalendarOAuthCallbackSchema,
  googleCalendarScopes,
} from "./contract.ts";

/** Where Google sends the hiring manager back after consent. */
export const googleCalendarCallbackPath =
  "/connect/google-calendar/callback" as const;
