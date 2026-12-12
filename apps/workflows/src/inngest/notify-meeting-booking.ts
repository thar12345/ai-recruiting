import {
  postMeetingBookingAlert,
  type MeetingBookingAlertPorts,
} from "@provena/application";
import {
  calcomBookingAlertRequestedEnvelopeSchema,
  calcomBookingAlertRequestedEventName,
} from "@provena/contracts";
import { cron, eventType, NonRetriableError, type Inngest } from "inngest";

export const calcomBookingAlertRequestedEvent = eventType(
  calcomBookingAlertRequestedEventName,
  { schema: calcomBookingAlertRequestedEnvelopeSchema, version: "1" },
);

/** The sweep that resumes an alert whose event was lost or that is due a retry. */
export const notifyMeetingBookingSchedule = "*/5 * * * *";
/** Two retries cover a database error; Slack retries are scheduled in SQL. */
export const notifyMeetingBookingRetries = 2;
const sweepLimit = 10;

async function attempt(
  ports: MeetingBookingAlertPorts,
  alertId: string | null,
) {
  try {
    const result = await postMeetingBookingAlert(ports, alertId);
    return { outcome: result.outcome, reasonCode: result.reasonCode };
  } catch {
    // Run history keeps the code only: a failure can carry query values.
    throw new Error("booking_alert_failed");
  }
}

/**
 * Posts the internal booked or cancelled alert to the one configured Provena
 * channel. The booking door wrote the alert row and its event; the claim reads
 * the candidate's name and the meeting time inside the posting step, which
 * returns outcome codes only. A lost Slack answer may post twice, preferred to
 * a missed booking. Four runs at once, one per alert.
 */
export function createNotifyMeetingBooking(
  inngest: Inngest,
  ports: MeetingBookingAlertPorts,
) {
  return inngest.createFunction(
    {
      id: "notify-calcom-booking-v1",
      name: "Notify Slack of a meeting booking",
      retries: notifyMeetingBookingRetries,
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      triggers: [
        calcomBookingAlertRequestedEvent,
        cron(notifyMeetingBookingSchedule),
      ],
    },
    async ({ event, step }) => {
      if (event.name === calcomBookingAlertRequestedEventName) {
        const parsed = calcomBookingAlertRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success)
          throw new NonRetriableError("booking_alert_event_invalid");
        return step.run("post-calcom-booking-alert", () =>
          attempt(ports, parsed.data.recordId),
        );
      }
      const outcomes: Record<string, number> = {};
      for (let index = 0; index < sweepLimit; index += 1) {
        const result = await step.run(
          `post-due-calcom-booking-alert-${index}`,
          () => attempt(ports, null),
        );
        if (result.outcome === "idle") break;
        outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
      }
      return { outcomes };
    },
  );
}
