import { z } from "zod";

import {
  roleIdSchema,
  scoreSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

const targetSourceSchema = z.enum([
  "mentioned",
  "market",
  "recommended",
  "member",
]);

const companyFields = {
  name: textSchema,
  why: textSchema,
  openness: scoreSchema,
  source: targetSourceSchema,
};

const rankedCompanySchema = z.object({
  ...companyFields,
  state: z.literal("ranked"),
  rank: z.number().int().positive(),
  status: z.enum(["searching", "queued", "exhausted"]),
});

const droppedCompanySchema = z.object({
  ...companyFields,
  state: z.literal("dropped"),
});

export const targetCompaniesSchema = z
  .object({
    roleId: roleIdSchema,
    companies: z
      .array(
        z.discriminatedUnion("state", [
          rankedCompanySchema,
          droppedCompanySchema,
        ]),
      )
      .min(1),
  })
  .superRefine(({ companies }, context) => {
    let ranked = 0;
    let droppedSeen = false;

    companies.forEach((company, index) => {
      if (company.state === "dropped") {
        droppedSeen = true;
        return;
      }
      ranked += 1;
      if (droppedSeen || company.rank !== ranked) {
        context.addIssue({
          code: "custom",
          message: "Ranked rows come first, numbered 1 to n in order.",
          path: ["companies", index],
        });
      }
    });
  });

export type TargetCompaniesData = z.infer<typeof targetCompaniesSchema>;

export const targetCompaniesSkeleton: V2ChatSkeletonShape = "list";
