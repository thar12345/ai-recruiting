import { randomUUID } from "node:crypto";
import { cron, eventType, NonRetriableError, type Inngest } from "inngest";
import type {
  LinkedInAdmissionPort,
  LinkedInStagePreparationPort,
} from "@provena/application";
import {
  linkedInAdmissionRequestedEnvelopeSchema,
  linkedInAdmissionRequestedEventName,
  linkedInEnrollmentAdmittedEnvelopeSchema,
  linkedInEnrollmentAdmittedEventName,
} from "@provena/contracts";

const admissionRequested = eventType(linkedInAdmissionRequestedEventName, {
  schema: linkedInAdmissionRequestedEnvelopeSchema,
  version: "1",
});
const enrollmentAdmitted = eventType(linkedInEnrollmentAdmittedEventName, {
  schema: linkedInEnrollmentAdmittedEnvelopeSchema,
  version: "1",
});
const maximumAdmissions = 100;
const admissionBudgetMilliseconds = 180_000;

/** SQL serializes candidate admission and owns enrollment/event idempotency.
 * Zero retries leave interrupted work to the bounded durable sweep. */
export function createAdmitLinkedInCandidates(
  inngest: Inngest,
  repository: LinkedInAdmissionPort,
  dependencies: Readonly<{ now: () => Date }> = { now: () => new Date() },
) {
  return inngest.createFunction(
    {
      id: "admit-linkedin-candidates-v1",
      name: "Admit LinkedIn candidates",
      retries: 0,
      concurrency: 1,
      triggers: [admissionRequested, cron("* * * * *")],
    },
    async ({ event, step }) => {
      let membershipId: string | null = null;
      let roleId: string | null = null;
      let correlationId: string | null = null;
      if (event.name === linkedInAdmissionRequestedEventName) {
        const parsed = linkedInAdmissionRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success)
          throw new NonRetriableError("linkedin_admission_event_invalid");
        membershipId = parsed.data.membershipId;
        roleId = parsed.data.roleId;
        correlationId = parsed.data.correlationId;
      }
      return step.run("admit-eligible-linkedin-candidates", async () => {
        try {
          const deadline =
            dependencies.now().getTime() + admissionBudgetMilliseconds;
          const correlation = correlationId ?? randomUUID();
          const memberships =
            membershipId === null
              ? (
                  await repository.listPendingLinkedInAdmissions({
                    roleId,
                    limit: maximumAdmissions,
                  })
                ).slice(0, maximumAdmissions)
              : [membershipId];
          const enrollmentIds: string[] = [];
          let admitted = 0;
          let alreadyAdmitted = 0;
          let excluded = 0;
          for (const selectedId of memberships) {
            if (dependencies.now().getTime() >= deadline) break;
            const result = await repository.admitLinkedInCandidate({
              membershipId: selectedId,
              correlationId: correlation,
            });
            if (result.outcome === "excluded") excluded += 1;
            else {
              enrollmentIds.push(result.enrollmentId);
              if (result.outcome === "admitted") admitted += 1;
              else alreadyAdmitted += 1;
            }
          }
          return { admitted, alreadyAdmitted, excluded, enrollmentIds };
        } catch {
          throw new Error("linkedin_admission_failed");
        }
      });
    },
  );
}

/** The event follows committed admission. SQL rechecks authority and reuses
 * durable stage intent, so duplicate deliveries cannot create another stage. */
export function createRequestLinkedInEnrollmentStage(
  inngest: Inngest,
  repository: LinkedInStagePreparationPort,
  dependencies: Readonly<{ now: () => Date }> = { now: () => new Date() },
) {
  return inngest.createFunction(
    {
      id: "request-linkedin-enrollment-stage-v1",
      name: "Request LinkedIn enrollment stage",
      retries: 0,
      concurrency: 1,
      triggers: [enrollmentAdmitted, cron("* * * * *")],
    },
    async ({ event, step }) => {
      let enrollmentId: string | null = null;
      let correlationId: string | null = null;
      if (event.name === linkedInEnrollmentAdmittedEventName) {
        const parsed = linkedInEnrollmentAdmittedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success)
          throw new NonRetriableError("linkedin_enrollment_event_invalid");
        enrollmentId = parsed.data.enrollmentId;
        correlationId = parsed.data.correlationId;
      }
      return step.run("request-inactive-linkedin-invite-stages", async () => {
        try {
          const deadline =
            dependencies.now().getTime() + admissionBudgetMilliseconds;
          const correlation = correlationId ?? randomUUID();
          const enrollments =
            enrollmentId === null
              ? (
                  await repository.listPendingLinkedInStageRequests({
                    limit: maximumAdmissions,
                  })
                ).slice(0, maximumAdmissions)
              : [enrollmentId];
          const stageIds: string[] = [];
          let deferred = 0;
          for (const selectedId of enrollments) {
            if (dependencies.now().getTime() >= deadline) break;
            const result = await repository.requestLinkedInStageForEnrollment({
              enrollmentId: selectedId,
              stage: "invite",
              correlationId: correlation,
            });
            if (result.outcome === "accepted") stageIds.push(result.stageId);
            else deferred += 1;
          }
          return { requested: stageIds.length, deferred, stageIds };
        } catch {
          throw new Error("linkedin_enrollment_stage_request_failed");
        }
      });
    },
  );
}
