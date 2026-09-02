import type {
  OutboxEventPublisherPort,
  PublishOutcome,
} from "@provena/application";

export interface InngestEventSender {
  readonly send: (event: {
    readonly data: unknown;
    readonly id: string;
    readonly name: string;
  }) => Promise<unknown>;
}

function statusCode(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || Array.isArray(error)) {
    return undefined;
  }
  for (const key of ["status", "statusCode"] as const) {
    const value = (error as Record<string, unknown>)[key];
    if (typeof value === "number" && Number.isInteger(value)) return value;
  }
  return undefined;
}

export function classifyInngestPublicationFailure(
  error: unknown,
): Extract<PublishOutcome, { outcome: "rejected" }> {
  const status = statusCode(error);
  if (status === 401 || status === 403) {
    return Object.freeze({
      errorCode: "inngest_unauthorized",
      outcome: "rejected",
      permanent: true,
    });
  }
  if (
    status !== undefined &&
    status >= 400 &&
    status < 500 &&
    ![408, 409, 425, 429].includes(status)
  ) {
    return Object.freeze({
      errorCode: "inngest_rejected",
      outcome: "rejected",
      permanent: true,
    });
  }
  return Object.freeze({
    errorCode: "inngest_unavailable",
    outcome: "rejected",
    permanent: false,
  });
}

export function createOutboxPublisher(
  inngest: InngestEventSender,
): OutboxEventPublisherPort {
  return Object.freeze({
    async publish(
      publication: Parameters<OutboxEventPublisherPort["publish"]>[0],
    ) {
      try {
        await inngest.send({
          data: publication.envelope,
          id: publication.externalEventId,
          name: publication.eventName,
        });
        return Object.freeze({
          externalEventId: publication.externalEventId,
          outcome: "accepted" as const,
        });
      } catch (error) {
        return classifyInngestPublicationFailure(error);
      }
    },
  });
}
