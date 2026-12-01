import { finishContextRequest } from "@provena/application";
import { contextAskOutcomes, contextRequestStatuses } from "@provena/domain";
import { z } from "zod";

import { defineMcpTool } from "../runner";

const outcomes = [
  "recorded",
  "request_closed",
  "not_found",
  "invalid_request",
] as const;

const resultsMaximum = 50;

type FinishOutput = Readonly<{
  outcome: (typeof outcomes)[number];
  requestStatus: (typeof contextRequestStatuses)[number] | null;
  recordedCount: number | null;
  alreadyReportedCount: number | null;
  asksStillOpenInRequest: number | null;
  anythingStillOpen: boolean | null;
  message: string;
}>;

const refusal = (
  outcome: "request_closed" | "not_found" | "invalid_request",
  message: string,
  requestStatus: FinishOutput["requestStatus"] = null,
): FinishOutput => ({
  outcome,
  requestStatus,
  recordedCount: null,
  alreadyReportedCount: null,
  asksStillOpenInRequest: null,
  anythingStillOpen: null,
  message,
});

function recordedMessage(count: number, anythingStillOpen: boolean | null) {
  const recorded = `Provena recorded ${String(count)} result${count === 1 ? "" : "s"}.`;
  if (anythingStillOpen === false)
    return `${recorded} Nothing else is open for this connection.`;
  if (anythingStillOpen === true)
    return `${recorded} More asks are open; call provena_start_sync to see them.`;
  return recorded;
}

/**
 * Report, for the asks of one request, whether the assistant found something. Provena keeps one
 * result per ask for this connection and says what is still open for it.
 */
export const finishRequestTool = defineMcpTool({
  name: "provena_finish_request",
  title: "Finish a Provena request",
  description:
    "Report, for each ask of one request, whether you found something, found nothing, could not reach the source, or declined. Provena stores one result per ask for this connection and answers with what it recorded and whether any ask is still open for this connection.",
  input: z.strictObject({
    requestId: z.uuid().describe("The request id from provena_start_sync."),
    results: z
      .array(
        z.strictObject({
          askId: z.uuid().describe("The ask id of one ask in this request."),
          outcome: z
            .enum(contextAskOutcomes)
            .describe("What happened when you looked for this ask."),
        }),
      )
      .min(1)
      .max(resultsMaximum)
      .describe("One result for each ask you are reporting, each ask once."),
  }),
  output: z.strictObject({
    outcome: z.enum(outcomes),
    requestStatus: z.enum(contextRequestStatuses).nullable(),
    recordedCount: z.number().int().nullable(),
    alreadyReportedCount: z.number().int().nullable(),
    asksStillOpenInRequest: z.number().int().nullable(),
    anythingStillOpen: z.boolean().nullable(),
    message: z.string().min(1),
  }),
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  run: async (ctx, input) => {
    const finished = await finishContextRequest(ctx.ports, {
      scope: ctx.scope,
      requestId: input.requestId.toLowerCase(),
      results: input.results.map((entry) => ({
        askId: entry.askId.toLowerCase(),
        outcome: entry.outcome,
      })),
      correlationId: ctx.correlationId,
    });
    switch (finished.outcome) {
      case "recorded": {
        const data: FinishOutput = {
          outcome: "recorded",
          requestStatus: finished.requestStatus,
          recordedCount: finished.recordedCount,
          alreadyReportedCount: finished.alreadyReportedCount,
          asksStillOpenInRequest: finished.openAskCount,
          anythingStillOpen: finished.anythingStillOpen,
          message: recordedMessage(
            finished.recordedCount,
            finished.anythingStillOpen,
          ),
        };
        return { ok: true, data };
      }
      case "request_closed":
        return {
          ok: true,
          data: refusal(
            "request_closed",
            "This request has closed and nothing was recorded. Call provena_start_sync for what is open.",
            finished.requestStatus,
          ),
        };
      case "not_found":
        return {
          ok: true,
          data: refusal(
            "not_found",
            "That request or one of its asks is not one of this connection's.",
          ),
        };
      case "invalid_request":
        return {
          ok: true,
          data: refusal(
            "invalid_request",
            "Send one result per ask, each ask once, at most 50.",
          ),
        };
    }
  },
});
