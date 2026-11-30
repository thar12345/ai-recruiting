import { sourcingRequirementVerdicts } from "@provena/contracts";
import { z } from "zod";
import { sourcingCompensationPolicySchema } from "@provena/contracts";

import { sourcingCardsPageResponseSchema } from "@/features/roles/sourcing-cards-contract";
import { candidateCompensationViewSchema } from "@/features/roles/compensation-contract";

/**
 * What `GET /api/chat/conversations/[conversationId]/packs/[packId]` answers and
 * the pack side panel reads. The server and the browser both import this file,
 * so it carries only schemas. The browser parses every answer with it: a card's
 * face, photo and links are personal data drawn into the page and followed.
 *
 * A row is exactly a Sourcing tab card row, plus one verdict per requirement.
 * Every bound repeats what the server reads, so an answer outside them did not
 * come from it.
 */
export const packPanelTabs = [
  "matches",
  "near_misses",
  "previously_seen",
  "decided",
  "above_budget",
] as const;
export type PackPanelTab = (typeof packPanelTabs)[number];

/** The most rows one page of a tab holds. A pack holds 50 candidates a band. */
export const packPanelPageSize = 50;

const uuid = z.uuid();
const count = z.number().int().min(0);

export const packPanelRequirementSchema = z.strictObject({
  id: z.string().min(1).max(200),
  label: z.string().max(200),
  protected: z.boolean(),
});
export type PackPanelRequirement = z.infer<typeof packPanelRequirementSchema>;

/**
 * PRO-527. A decided row's switch: the decision it stands on and the Candidacy
 * lock version to fence a change to. Present only where the database says the
 * decision can be changed now; a row with none offers no switch, whatever the
 * reason (published, suppressed, a superseded run, a Role or Brain that cannot
 * accept it) and also when that read could not be made.
 */
export const packPanelDecisionSwitchSchema = z.strictObject({
  action: z.enum(["approve", "reject"]),
  candidacyLockVersion: z.string().regex(/^(0|[1-9]\d*)$/u),
  reviewActionId: uuid,
});
export type PackPanelDecisionSwitch = z.infer<
  typeof packPanelDecisionSwitchSchema
>;

export const packPanelRowSchema =
  sourcingCardsPageResponseSchema.shape.rows.element.extend({
    compensation: candidateCompensationViewSchema.nullable().optional(),
    decisionSwitch: packPanelDecisionSwitchSchema.nullable(),
    /** One per pack requirement, in the pack's requirement order. */
    verdicts: z
      .array(
        z.strictObject({
          requirementId: z.string().min(1).max(200),
          verdict: z.enum(sourcingRequirementVerdicts),
        }),
      )
      .max(12),
  });
export type PackPanelRow = z.infer<typeof packPanelRowSchema>;

/** Why a pack panel read was refused. */
export const packPanelRefusalCodes = [
  "actor_forbidden",
  "invalid_request",
  "not_found",
  "not_ready",
  "unauthenticated",
  "unavailable",
] as const;
export type PackPanelRefusalCode = (typeof packPanelRefusalCodes)[number];

export const packPanelRefusalSchema = z.strictObject({
  code: z.enum(packPanelRefusalCodes),
  status: z.literal("refused"),
});

export const packPanelResponseSchema = z.strictObject({
  compensationPolicy: sourcingCompensationPolicySchema.nullable().optional(),
  /** Today's UTC calendar day, read once on the server, so a stint's length is
   * measured against one injected date and not a clock in the browser. */
  asOfUtc: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  /** Counts for the four disjoint groups in the pack. */
  counts: z.strictObject({
    decided: count,
    aboveBudget: count.optional(),
    matches: count,
    nearMisses: count,
    previouslySeen: count,
  }),
  /** What the outreach suggestion counts: the pack's approved candidates, and
   * how many of them are suppressed now. */
  outreach: z.strictObject({
    approvedCount: count,
    approvedSuppressedCount: count,
  }),
  /** Whether the chat's own record shows this pack at the tool call the panel
   * was opened from. A URL names the call and the Member can edit it, so a pack
   * that is not bound opens to read, with no decision controls. */
  bound: z.boolean(),
  packId: uuid,
  pagination: sourcingCardsPageResponseSchema.shape.pagination,
  /** An archived chat opens its pack to read, with no decision controls. */
  readOnly: z.boolean(),
  requirements: z.array(packPanelRequirementSchema).max(12),
  review: sourcingCardsPageResponseSchema.shape.review,
  roleId: uuid,
  rows: z.array(packPanelRowSchema).max(100),
  run: z.strictObject({
    runNumber: z.number().int().min(1),
    source: z.enum(["crust_search", "exa_search"]),
    status: z.string().min(1).max(50),
    threadNumber: z.number().int().min(1),
  }),
  status: z.literal("ok"),
  /** The shown rows whose person is suppressed now, decided ones included. */
  suppressedResultIds: z.array(uuid).max(100),
  tab: z.enum(packPanelTabs),
  threadId: uuid,
});
export type PackPanelResponse = z.infer<typeof packPanelResponseSchema>;

export const packPreviewSize = 4;

/** One avatar of a pack card: the initials stay the fallback when the photo is
 * absent or fails to load. */
export const packPreviewFaceSchema = z.strictObject({
  initials: z.string().min(1).max(8),
  photoUrl: packPanelRowSchema.shape.photoUrl,
});

export const packPreviewResponseSchema = z.strictObject({
  faces: z.array(packPreviewFaceSchema).max(packPreviewSize),
  matches: count,
  nearMisses: count,
});
export type PackPreviewResponse = z.infer<typeof packPreviewResponseSchema>;

/** What a read of a pack knows; the route adds the status, whether the chat is
 * archived and whether the tool call shows the pack. */
export const packPanelDataSchema = packPanelResponseSchema.omit({
  bound: true,
  readOnly: true,
  status: true,
});
export type PackPanelData = z.infer<typeof packPanelDataSchema>;

/** The query the route accepts: the tool call the panel was opened from, the
 * page, the Role the pack belongs to and the tab. */
export const packPanelQuerySchema = z.strictObject({
  call: uuid,
  page: z.string().regex(/^[1-9][0-9]{0,5}$/u),
  preview: z.literal("1").optional(),
  role: uuid,
  tab: z
    .enum([...packPanelTabs, "approved", "rejected"])
    .transform((tab): PackPanelTab =>
      tab === "approved" || tab === "rejected" ? "decided" : tab,
    ),
});

export function packPanelPath(
  conversationId: string,
  packId: string,
  query: Readonly<{
    page: number;
    preview?: boolean;
    roleId: string;
    tab: PackPanelTab;
    toolCallId: string;
  }>,
): string {
  const params = new URLSearchParams({
    call: query.toolCallId,
    page: String(query.page),
    role: query.roleId,
    tab: query.tab,
  });
  if (query.preview) params.set("preview", "1");
  return `/api/chat/conversations/${conversationId}/packs/${packId}?${params.toString()}`;
}
