import { z } from "zod";

import { sampleRoles } from "@/features/v2/sample-data/shared";

import {
  roleIdSchema,
  textSchema,
  v2ChatTargetSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const needsYouDigestItemKinds = [
  "review",
  "reply",
  "paused",
  "brief",
  "template",
  "client",
] as const;

export type NeedsYouDigestItemKind = (typeof needsYouDigestItemKinds)[number];

const urgentKinds: ReadonlySet<NeedsYouDigestItemKind> = new Set([
  "reply",
  "paused",
  "client",
]);

/** A held reply, a paused role and a late client decision cannot wait. */
export function isNeedsYouDigestUrgentKind(
  kind: NeedsYouDigestItemKind,
): boolean {
  return urgentKinds.has(kind);
}

const itemSchema = z.object({
  kind: z.enum(needsYouDigestItemKinds),
  title: textSchema,
  reason: textSchema,
  /** Fixed by `kind`; the schema rejects a payload where they disagree. */
  urgent: z.boolean(),
  target: v2ChatTargetSchema,
});

export type NeedsYouDigestItem = z.infer<typeof itemSchema>;

export const needsYouDigestSchema = z
  .discriminatedUnion("state", [
    z.object({
      state: z.literal("items"),
      roleId: roleIdSchema,
      items: z.array(itemSchema).min(1),
    }),
    z.object({
      state: z.literal("clear"),
      roleId: roleIdSchema,
      sourcing: z.enum(["running", "paused"]),
    }),
  ])
  .superRefine((data, context) => {
    if (data.state !== "items") return;

    const companyId = sampleRoles.find(
      ({ id }) => id === data.roleId,
    )?.companyId;

    data.items.forEach((item, index) => {
      if (item.urgent !== isNeedsYouDigestUrgentKind(item.kind)) {
        context.addIssue({
          code: "custom",
          message: "urgent must follow the kind",
          path: ["items", index, "urgent"],
        });
      }
      if (item.target.role !== undefined && item.target.role !== data.roleId) {
        context.addIssue({
          code: "custom",
          message: "target role must be the digest's role",
          path: ["items", index, "target", "role"],
        });
      }
      if (
        item.target.company !== undefined &&
        item.target.company !== companyId
      ) {
        context.addIssue({
          code: "custom",
          message: "target company must be the role's company",
          path: ["items", index, "target", "company"],
        });
      }
    });
  });

export type NeedsYouDigestData = z.infer<typeof needsYouDigestSchema>;

export const needsYouDigestSkeleton: V2ChatSkeletonShape = "list";
