import {
  candidacyOrigins,
  candidatePipelineStates,
  type CandidatePipelineState,
} from "@provena/domain";
import { z } from "zod";

import { sourcingProfileResponseSchema } from "@/features/roles/sourcing-profile-contract";

/**
 * What `GET /api/roles/{roleId}/candidates/detail` answers: one candidacy of
 * the Role for the Candidates tab's slide-over, as the detail door reads it.
 * The server and the browser both import this file, so it carries no
 * server-only code. The browser parses every answer with it, because a
 * profile and a history are personal data drawn into the page.
 *
 * The profile is the Review facets answer unchanged, so the card's own
 * experience and education render it. The history never carries the reason a
 * Member gave for a state change.
 */
const pipelineStates: ReadonlySet<string> = new Set(candidatePipelineStates);
const pipelineState = z.custom<CandidatePipelineState>(
  (value) => typeof value === "string" && pipelineStates.has(value),
);
const rowText = z.string().max(1_000);
const instant = z.iso.datetime({ offset: true });

export const candidateDetailHistoryLimit = 500;

const historyEvent = z.strictObject({
  actorDisplayName: rowText.nullable(),
  actorKind: z.enum([
    "member",
    "person",
    "external_user",
    "system",
    "provider",
  ]),
  fromState: pipelineState.nullable(),
  occurredAt: instant,
  sequenceNumber: z.number().int().min(1),
  toState: pipelineState,
});

const foundBy = z.strictObject({
  source: z.enum(["crust_search", "linkedin_url_import", "exa_search"]),
  threadId: z.uuid(),
  threadNumber: z.number().int().min(1),
  title: rowText.nullable(),
});

export const candidateDetailResponseSchema = z.strictObject({
  candidacyId: z.uuid(),
  currentCompanyName: rowText.nullable(),
  currentState: pipelineState,
  currentTitle: rowText.nullable(),
  foundBy: foundBy.nullable(),
  fullName: rowText.min(1),
  headline: rowText.nullable(),
  history: z.array(historyEvent).min(1).max(candidateDetailHistoryLimit),
  linkedinOnly: z.boolean(),
  origin: z.enum(candidacyOrigins),
  profile: sourcingProfileResponseSchema.nullable(),
  score: z
    .string()
    .regex(/^(?:100\.0000|\d{1,2}\.\d{4})$/u)
    .nullable(),
  stateSince: instant,
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable(),
});

export type CandidateDetailResponse = z.infer<
  typeof candidateDetailResponseSchema
>;
