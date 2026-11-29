import {
  deliverLandingSearchRequest,
  type LandingSearchDeliveryPorts,
} from "@provena/application";
import {
  landingSearchNotifyRequestedEnvelopeSchema,
  landingSearchNotifyRequestedEventName,
} from "@provena/contracts";
import { cron, eventType, NonRetriableError, type Inngest } from "inngest";

const landingSearchNotifyRequestedEvent = eventType(
  landingSearchNotifyRequestedEventName,
  {
    schema: landingSearchNotifyRequestedEnvelopeSchema,
    version: "1",
  },
);
const sweepLimit = 10;

/** The event is the fast path. The sweep picks up due retries and requests
 * accepted before the destination was configured. Limit Slack pressure to one
 * run. Database claims fence overlap and an uncertain delivery is never replayed. */
export function createNotifyLandingSearchRequest(
  inngest: Inngest,
  ports: LandingSearchDeliveryPorts,
) {
  async function attempt(requestId: string | null) {
    try {
      return await deliverLandingSearchRequest(ports, requestId);
    } catch {
      throw new Error("landing_search_request_delivery_failed");
    }
  }
  return inngest.createFunction(
    {
      id: "notify-landing-search-request-v1",
      name: "Notify Slack of a landing search request",
      retries: 2,
      concurrency: [{ limit: 1 }],
      triggers: [landingSearchNotifyRequestedEvent, cron("* * * * *")],
    },
    async ({ event, step }) => {
      if (event.name === landingSearchNotifyRequestedEventName) {
        const parsed = landingSearchNotifyRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success)
          throw new NonRetriableError("landing_search_request_event_invalid");
        return step.run("post-search-request", () =>
          attempt(parsed.data.recordId),
        );
      }
      const counts: Record<string, number> = {};
      for (let index = 0; index < sweepLimit; index += 1) {
        const { outcome } = await step.run(
          `post-next-search-request-${index}`,
          () => attempt(null),
        );
        if (outcome === "idle") break;
        counts[outcome] = (counts[outcome] ?? 0) + 1;
      }
      return { counts };
    },
  );
}
