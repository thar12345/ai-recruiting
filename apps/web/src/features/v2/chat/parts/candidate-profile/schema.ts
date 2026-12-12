import { z } from "zod";

import {
  contactKinds,
  type CandidateStage,
  type ContactStatus,
} from "@/features/v2/sample-data/candidates";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

const mustHaveSchema = z
  .object({
    label: textSchema,
    status: z.enum(["met", "unclear", "notMet"]),
    /** Verbatim profile text that supports the reading. */
    quote: textSchema.optional(),
    /** Why there is no quote, for a reading the profile cannot back. */
    note: textSchema.optional(),
  })
  .superRefine((item, context) => {
    if ((item.quote === undefined) === (item.note === undefined)) {
      context.addIssue({
        code: "custom",
        message: "A must-have has either a quote or a note",
      });
    }
    if (item.status === "met" && item.quote === undefined) {
      context.addIssue({
        code: "custom",
        message: "A met must-have needs a quote from the profile",
        path: ["quote"],
      });
    }
  });

const contactStatuses = [
  "verified",
  "found",
  "risky",
  "notFound",
  "pending",
] as const satisfies readonly ContactStatus[];

const contactSchema = z.object({
  channel: z.enum(contactKinds),
  status: z.enum(contactStatuses),
});

const candidateStages = [
  "ready",
  "contacted",
  "replied",
  "withClient",
  "interviewing",
  "declined",
  "optedOut",
] as const satisfies readonly CandidateStage[];

const proposalIdSchema = textSchema.regex(/^candidate-profile\.[a-z-]+$/u);

const decisionSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("awaiting"),
    approveProposalId: proposalIdSchema,
    rejectProposalId: proposalIdSchema,
  }),
  z.object({
    state: z.literal("decided"),
    stage: z.enum(candidateStages),
    detail: textSchema.optional(),
  }),
]);

export const candidateProfileSchema = z
  .object({
    name: textSchema,
    headline: textSchema,
    verdict: z.enum(["strong", "maybe", "secondLook"]),
    mustHaves: z.array(mustHaveSchema).min(1).max(6),
    location: textSchema,
    personaCompany: textSchema,
    linkedinUrl: z
      .url({
        protocol: /^https$/u,
        hostname: /^(?:www\.)?linkedin\.com$/u,
      })
      .optional(),
    contacts: z.array(contactSchema).max(contactKinds.length),
    decision: decisionSchema,
  })
  .superRefine((profile, context) => {
    const channels = profile.contacts.map(({ channel }) => channel);

    if (new Set(channels).size !== channels.length) {
      context.addIssue({
        code: "custom",
        message: "Each contact channel appears once",
        path: ["contacts"],
      });
    }
    if (
      profile.decision.state === "decided" &&
      profile.decision.stage === "optedOut" &&
      profile.contacts.length > 0
    ) {
      context.addIssue({
        code: "custom",
        message: "An opted-out candidate shows no contact details",
        path: ["contacts"],
      });
    }
  });

export type CandidateProfileData = z.infer<typeof candidateProfileSchema>;

export const candidateProfileSkeleton: V2ChatSkeletonShape = "card";
