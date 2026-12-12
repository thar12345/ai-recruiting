import "server-only";

export {
  createGoogleCalendarFromSender,
  type GoogleCalendarAdapter,
  type GoogleCalendarEventsQuery,
  type GoogleCalendarFetch,
  type GoogleCalendarOAuthClient,
} from "./client.ts";
export {
  googleCalendarScopes,
  parseGoogleCalendarEvent,
  type GoogleCalendarEvent,
  type GoogleCalendarEventPage,
} from "./contract.ts";
export {
  projectGoogleCalendarEvent,
  projectGoogleCalendarPage,
  type GoogleCalendarSyncFilter,
} from "./projection.ts";
