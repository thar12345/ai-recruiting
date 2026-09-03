import type { Instantly } from "@instantlyai/sdk";
import type { SendingInfrastructurePort } from "@provena/application";

import { parseResponse, type InstantlyCallRunner } from "./client.ts";
import { mapBackgroundJobStatus } from "./mapping.ts";
import { backgroundJobSchema } from "./schemas.ts";

type JobOperations = Pick<SendingInfrastructurePort, "readBackgroundJob">;

export function createJobOperations(
  client: Instantly,
  execute: InstantlyCallRunner,
): JobOperations {
  return {
    readBackgroundJob: (input, context) =>
      execute("readBackgroundJob", context, async (signal, tally) => {
        const job = parseResponse(
          backgroundJobSchema,
          await client.backgroundJobs.get(input.jobId, undefined, { signal }),
        );
        return Object.freeze({
          jobId: job.id,
          progress: Math.round(job.progress),
          status: mapBackgroundJobStatus(job.status, tally),
        });
      }),
  };
}
