import {
  loadAgentRoleBrief,
  type LoadAgentRoleBriefResult,
} from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import {
  cutToJsonBytes,
  fitTextItems,
  jsonByteLength,
  maskedExcerpt,
  maskedText,
} from "../model-text.ts";
import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";
import { defineAgentTool, modelOutputByteLimit } from "../runner.ts";

const failures = {
  role_brief_forbidden: { code: "actor_forbidden", status: "refused" },
  role_brief_role_not_found: { code: "not_found", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<LoadAgentRoleBriefResult>,
  ToolFailure
>;

const modelNameLength = 80;
const itemTextLength = 600;
const jobDescriptionTextLength = 8_000;

/**
 * The text a model reads of a brief, in JSON bytes. Without a `part` the three
 * sources share a summary; with one, that source gets nearly all of the room.
 * The sum stays well under the 4 KiB projection limit, and the projection is
 * shrunk further when the names and ids take more than their usual share.
 */
const summaryBudgets = {
  companyBrain: 700,
  jobDescription: 900,
  roleBrain: 1_900,
} as const;
const partBudget = 3_200;
/**
 * The most text of one source the stored result keeps, in JSON bytes. Only a
 * model reads it, and never more than `partBudget`, so the rest would only
 * grow the stored result toward its limit.
 */
const storedTextBudget = 4_096;

const input = z.strictObject({
  part: z.enum(["role_brain", "company_brain", "job_description"]).nullable(),
  roleId: z.uuid(),
});

const output = toolResultDataSchemas.role_brief;

const modelItem = z.strictObject({
  ordinal: output.shape.roleBrain.shape.items.element.shape.ordinal,
  section: z.string().max(64),
  text: z.string().max(itemTextLength),
});
const modelBrain = z.strictObject({
  itemCount: output.shape.companyBrain.shape.itemCount,
  items: z.array(modelItem).max(80),
  truncated: z.boolean(),
  versionNumber: output.shape.companyBrain.shape.versionNumber,
});

const modelOutput = z.strictObject({
  company: z.strictObject({
    companyId: z.guid(),
    name: z.string().max(modelNameLength),
  }),
  companyBrain: modelBrain,
  jobDescription: z
    .strictObject({
      characterCount: z.int().min(0),
      sourceKind: output.shape.jobDescription.unwrap().shape.sourceKind,
      text: z.string().max(jobDescriptionTextLength).nullable(),
      truncated: z.boolean(),
    })
    .nullable(),
  part: output.shape.part,
  roleBrain: z.strictObject({
    ...modelBrain.shape,
    state: output.shape.roleBrain.shape.state,
  }),
  roleId: z.guid(),
  status: output.shape.status,
  title: z.string().max(modelNameLength),
});
type ModelOutput = z.infer<typeof modelOutput>;
type Data = z.infer<typeof output>;

type Budgets = Readonly<{
  companyBrain: number;
  jobDescription: number;
  roleBrain: number;
}>;

function budgetsFor(part: Data["part"], scale: number): Budgets {
  const base: Budgets =
    part === null
      ? summaryBudgets
      : {
          companyBrain: part === "company_brain" ? partBudget : 0,
          jobDescription: part === "job_description" ? partBudget : 0,
          roleBrain: part === "role_brain" ? partBudget : 0,
        };
  return {
    companyBrain: Math.floor(base.companyBrain * scale),
    jobDescription: Math.floor(base.jobDescription * scale),
    roleBrain: Math.floor(base.roleBrain * scale),
  };
}

function brainView(
  brain: Readonly<{
    itemCount: number;
    items: readonly Readonly<{
      ordinal?: number | undefined;
      section: string;
      text: string;
    }>[];
    truncated: boolean;
    versionNumber: number | null;
  }>,
  budget: number,
) {
  const fitted = fitTextItems(
    brain.items.map((item) => ({
      ordinal: item.ordinal,
      section: item.section,
      text: maskedText(item.text, itemTextLength),
    })),
    budget,
  );
  return {
    itemCount: brain.itemCount,
    items: [...fitted.items],
    truncated:
      brain.truncated ||
      fitted.truncated ||
      brain.itemCount > fitted.items.length,
    versionNumber: brain.versionNumber,
  };
}

function project(data: Data, budgets: Budgets): ModelOutput {
  const jobDescription = data.jobDescription;
  let jobView: ModelOutput["jobDescription"] = null;
  if (jobDescription !== null) {
    const masked =
      jobDescription.text === null
        ? null
        : maskedText(jobDescription.text, jobDescriptionTextLength);
    const text =
      masked === null || budgets.jobDescription < 24
        ? null
        : cutToJsonBytes(masked, budgets.jobDescription);
    jobView = {
      characterCount: jobDescription.characterCount,
      sourceKind: jobDescription.sourceKind,
      text,
      truncated:
        jobDescription.truncated ||
        (jobDescription.characterCount > 0 && text !== masked) ||
        (jobDescription.characterCount > 0 && text === null),
    };
  }
  return {
    company: {
      companyId: data.company.companyId,
      name: boundedText(maskedText(data.company.name, modelNameLength)),
    },
    companyBrain: brainView(data.companyBrain, budgets.companyBrain),
    jobDescription: jobView,
    part: data.part,
    roleBrain: {
      ...brainView(data.roleBrain, budgets.roleBrain),
      state: data.roleBrain.state,
    },
    roleId: data.roleId,
    status: data.status,
    title: maskedText(data.title, modelNameLength),
  };
}

export const rolesGetBrief = defineAgentTool({
  description:
    "Read a Role's context by Role id: its Role Brain (and whether it is approved), its Company's Brain and its job description, as short masked text. Default is a summary of all three; set `part` to role_brain, company_brain or job_description for one in depth. Each source says if it was cut. Works before a Role is in focus.",
  gates: [],
  input,
  modelOutput,
  name: "roles_get_brief",
  output,
  personalData: "none",
  resultKind: "role_brief",
  run: async (ctx, request) => {
    const result = await loadAgentRoleBrief(ctx.ports, {
      ...ctx.actor,
      roleId: request.roleId,
    });
    if (!result.ok) return failureResult(failures, result.error.code);
    const { brief } = result;
    if (
      ctx.scope.companyId !== null &&
      ctx.scope.companyId.toLowerCase() !== brief.companyId.toLowerCase()
    ) {
      return {
        code: "scope_mismatch",
        reason: "role_outside_company_focus",
        status: "refused",
      };
    }
    const { part } = request;
    const wants = (source: NonNullable<Data["part"]>) =>
      part === null || part === source;
    // Brain text is masked, then only as much as a model can read is kept.
    const brainOf = (
      source: NonNullable<Data["part"]>,
      brain: Readonly<{
        itemCount: number;
        items: readonly Readonly<{
          ordinal: number;
          section: string;
          text: string;
          truncated: boolean;
        }>[];
        versionNumber: number | null;
      }>,
    ) => {
      const excerpts = wants(source)
        ? brain.items.map((item) => ({
            excerpt: maskedExcerpt(item.text, itemTextLength, item.truncated),
            ordinal: item.ordinal,
            section: item.section,
          }))
        : [];
      const fitted = fitTextItems(
        excerpts.map(({ excerpt, ordinal, section }) => ({
          ordinal,
          section,
          text: excerpt.text,
        })),
        storedTextBudget,
      );
      return {
        itemCount: brain.itemCount,
        items: [...fitted.items],
        truncated:
          fitted.truncated ||
          brain.itemCount > fitted.items.length ||
          excerpts.some(({ excerpt }) => excerpt.cut),
        versionNumber: brain.versionNumber,
      };
    };
    const job = brief.jobDescription;
    const jobExcerpt =
      job === null || job.text === null || !wants("job_description")
        ? null
        : maskedExcerpt(job.text, jobDescriptionTextLength, job.truncated);
    const storedJob =
      jobExcerpt === null
        ? null
        : cutToJsonBytes(jobExcerpt.text, storedTextBudget);
    return {
      data: {
        company: {
          companyId: brief.companyId,
          name: brief.companyName,
          slug: brief.companySlug,
        },
        companyBrain: brainOf("company_brain", brief.companyBrain),
        jobDescription:
          job === null
            ? null
            : {
                characterCount: job.characterCount,
                sourceKind: job.sourceKind,
                text: storedJob,
                truncated:
                  job.truncated ||
                  (jobExcerpt !== null &&
                    (jobExcerpt.cut || storedJob !== jobExcerpt.text)),
              },
        part,
        roleBrain: {
          ...brainOf("role_brain", brief.roleBrain),
          state: brief.roleBrain.state,
        },
        roleId: brief.roleId,
        status: brief.roleStatus,
        title: brief.roleTitle,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "none",
  targets: (request) => ({ companyId: null, roleId: request.roleId }),
  tier: "read",
  toModel: (data) => {
    // Shrink every text budget until the whole projection, ids and names
    // included, is inside the limit; with no text at all it always is.
    let scale = 1;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const model = project(data, budgetsFor(data.part, scale));
      if (jsonByteLength(model) <= modelOutputByteLimit) return model;
      scale *= 0.8;
    }
    return project(data, budgetsFor(data.part, 0));
  },
  version: 1,
});
