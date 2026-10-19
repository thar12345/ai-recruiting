import {
  parseHeyReachExportScope,
  type HeyReachExportScope,
} from "@provena/domain";
import { z } from "zod";

const candidateSchema = z
  .object({
    membershipId: z.uuid(),
    fullName: z.string().refine((name) => name.trim().length > 0),
    kind: z.enum(["exportable", "no_linkedin_url"]),
  })
  .strict();
const previewSchema = z
  .object({
    outcome: z.literal("loaded"),
    roleId: z.uuid(),
    scope: z.unknown(),
    candidates: z.array(candidateSchema),
  })
  .strict();

export type HeyReachExportPreview =
  | Readonly<{ outcome: "unavailable" }>
  | Readonly<{
      outcome: "loaded";
      roleId: string;
      scope: HeyReachExportScope;
      candidates: readonly z.infer<typeof candidateSchema>[];
    }>;

/** Complete named scope only. CSV values and Storage identifiers stay server-side. */
export function parseHeyReachExportPreview(
  value: unknown,
  expected: Readonly<{ roleId: string; scope: HeyReachExportScope }>,
): HeyReachExportPreview {
  const unavailable = { outcome: "unavailable" } as const;
  const parsed = previewSchema.safeParse(value);
  if (!parsed.success || parsed.data.roleId !== expected.roleId)
    return unavailable;
  const scope = parseHeyReachExportScope(parsed.data.scope);
  if (
    scope === null ||
    scope.kind !== expected.scope.kind ||
    (scope.kind === "batch" &&
      (expected.scope.kind !== "batch" ||
        scope.batchId !== expected.scope.batchId)) ||
    (scope.kind === "export" &&
      (expected.scope.kind !== "export" ||
        scope.exportId !== expected.scope.exportId)) ||
    (scope.kind === "member" &&
      (expected.scope.kind !== "member" ||
        scope.membershipId !== expected.scope.membershipId))
  )
    return unavailable;
  const seen = new Set<string>();
  for (const row of parsed.data.candidates) {
    if (
      seen.has(row.membershipId) ||
      (scope.kind === "member" && row.membershipId !== scope.membershipId)
    )
      return unavailable;
    seen.add(row.membershipId);
  }
  return {
    outcome: "loaded",
    roleId: expected.roleId,
    scope,
    candidates: parsed.data.candidates,
  };
}
