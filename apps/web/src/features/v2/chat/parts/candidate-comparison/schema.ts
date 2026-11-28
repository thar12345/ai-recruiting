import { z } from "zod";

import {
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

const comparedSchema = z
  .object({
    state: z.literal("compared"),
    roleId: roleIdSchema,
    candidates: z
      .array(
        z.object({
          id: textSchema,
          name: textSchema,
          verdict: z.enum(["strong", "maybe", "secondLook"]),
          company: textSchema,
        }),
      )
      .min(2)
      .max(3),
    rows: z
      .array(
        z.object({
          mustHave: textSchema,
          cells: z.array(
            z.object({
              status: z.enum(["met", "unclear", "notMet"]),
              quote: textSchema,
              /** A `note` is the judge's own words, not a quote from the profile. */
              evidence: z.enum(["quote", "note"]).optional(),
            }),
          ),
        }),
      )
      .min(1),
  })
  .superRefine((data, context) => {
    if (
      new Set(data.candidates.map(({ id }) => id)).size !==
      data.candidates.length
    ) {
      context.addIssue({
        code: "custom",
        message: "Candidate ids must be unique",
        path: ["candidates"],
      });
    }
    data.rows.forEach((row, index) => {
      if (row.cells.length !== data.candidates.length) {
        context.addIssue({
          code: "custom",
          message: "Every row needs one cell per candidate",
          path: ["rows", index, "cells"],
        });
      }
    });
  });

const differentRolesSchema = z
  .object({
    state: z.literal("differentRoles"),
    candidates: z
      .array(
        z.object({ id: textSchema, name: textSchema, roleId: roleIdSchema }),
      )
      .min(2)
      .max(3),
  })
  .superRefine((data, context) => {
    if (new Set(data.candidates.map(({ roleId }) => roleId)).size < 2) {
      context.addIssue({
        code: "custom",
        message: "Candidates must be on at least two different roles",
        path: ["candidates"],
      });
    }
  });

export const candidateComparisonSchema = z.discriminatedUnion("state", [
  comparedSchema,
  differentRolesSchema,
]);

export type CandidateComparisonData = z.infer<typeof candidateComparisonSchema>;

export type ComparedCandidates = Extract<
  CandidateComparisonData,
  { state: "compared" }
>;

export type DifferentRolesData = Extract<
  CandidateComparisonData,
  { state: "differentRoles" }
>;

export const candidateComparisonSkeleton: V2ChatSkeletonShape = "card";
