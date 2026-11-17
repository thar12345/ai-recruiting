import {
  loadCompanyBrainState,
  loadCompanyIdentityById,
  type CompanyBrainSectionSnapshot,
} from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { companyBrainSections } from "@provena/domain";
import { z } from "zod";

import {
  fitTextItems,
  jsonByteLength,
  maskedExcerpt,
  maskedText,
} from "../model-text.ts";
import { failureResult } from "../outcome-map.ts";
import { defineAgentTool, modelOutputByteLimit } from "../runner.ts";
import { companyReadFailures } from "./company-read-failures.ts";

const modelNameLength = 80;
const itemTextLength = 600;
/**
 * The most item text the stored result keeps, in JSON bytes. A model never
 * reads more than fits in its 4 KiB projection, so the rest would only grow the
 * stored result.
 */
const storedTextBudget = 4_096;

const input = z.strictObject({
  companyId: z.uuid(),
  section: z.enum(companyBrainSections).nullable(),
});

const output = toolResultDataSchemas.company_brain;
type Data = z.infer<typeof output>;

const modelOutput = z.strictObject({
  company: z.strictObject({
    companyId: z.guid(),
    name: z.string().max(modelNameLength),
  }),
  contentState: output.shape.contentState,
  itemCount: output.shape.itemCount,
  items: output.shape.items,
  research: output.shape.research,
  section: output.shape.section,
  sections: output.shape.sections,
  truncated: z.boolean(),
  versionNumber: output.shape.versionNumber,
});
type ModelOutput = z.infer<typeof modelOutput>;

/**
 * The items to read, in reading order. A summary takes the first item of every
 * section, then the second of every section, so a model sees the Brain's
 * breadth before any one section's depth; a named section is read in order.
 */
function itemsToRead(
  sections: readonly CompanyBrainSectionSnapshot[],
  section: Data["section"],
) {
  if (section !== null) {
    return sections
      .filter((candidate) => candidate.section === section)
      .flatMap((candidate) =>
        candidate.items.map((item) => ({
          section: candidate.section,
          text: item.text,
        })),
      );
  }
  const depth = Math.max(0, ...sections.map((entry) => entry.items.length));
  const ordered: { section: Data["section"] & string; text: string }[] = [];
  for (let ordinal = 0; ordinal < depth; ordinal += 1) {
    for (const entry of sections) {
      const item = entry.items[ordinal];
      if (item !== undefined) {
        ordered.push({ section: entry.section, text: item.text });
      }
    }
  }
  return ordered;
}

function project(data: Data): ModelOutput {
  const base: ModelOutput = {
    company: {
      companyId: data.company.companyId,
      name: maskedText(data.company.name, modelNameLength),
    },
    contentState: data.contentState,
    itemCount: data.itemCount,
    items: [],
    research: data.research,
    section: data.section,
    sections: data.sections,
    truncated: true,
    versionNumber: data.versionNumber,
  };
  const room = modelOutputByteLimit - jsonByteLength(base);
  const fitted = fitTextItems(data.items, room);
  return {
    ...base,
    items: [...fitted.items],
    truncated: data.truncated || fitted.truncated,
  };
}

export const companiesGetBrain = defineAgentTool({
  description:
    "Read a Company's Brain by Company id; no Role needed. Gives its state, research status, items per section and short masked text. Set `section` to read one section in depth.",
  gates: [],
  input,
  modelOutput,
  name: "companies_get_brain",
  output,
  personalData: "none",
  resultKind: "company_brain",
  run: async (ctx, request) => {
    const query = { ...ctx.actor, companyId: request.companyId };
    const identity = await loadCompanyIdentityById(ctx.ports, query);
    if (!identity.ok) {
      return failureResult(companyReadFailures, identity.error.code);
    }
    const state = await loadCompanyBrainState(ctx.ports, {
      ...query,
      asOf: ctx.now(),
    });
    if (!state.ok) return failureResult(companyReadFailures, state.error.code);
    const { content, research } = state.view;
    if (research.state === "unavailable") {
      return {
        reason: "company_brain_unavailable",
        retryable: false,
        status: "unavailable",
      };
    }
    const sections = content.state === "absent" ? [] : content.sections;
    const wanted = itemsToRead(sections, request.section);
    // Brain text is masked first, so an address or number is never left
    // half-cut, and then only as much as a model can read is kept.
    const excerpts = wanted.map((item) => ({
      excerpt: maskedExcerpt(item.text, itemTextLength, false),
      section: item.section,
    }));
    const fitted = fitTextItems(
      excerpts.map(({ excerpt, section }) => ({
        section,
        text: excerpt.text,
      })),
      storedTextBudget,
    );
    return {
      data: {
        company: {
          companyId: identity.identity.companyId,
          name: identity.identity.name,
          slug: identity.identity.slug,
        },
        contentState: content.state,
        itemCount: sections.reduce(
          (total, entry) => total + entry.items.length,
          0,
        ),
        items: [...fitted.items],
        research: research.state,
        section: request.section,
        sections: sections.map((entry) => ({
          coverage: entry.coverage,
          itemCount: entry.items.length,
          section: entry.section,
        })),
        truncated:
          fitted.truncated || excerpts.some(({ excerpt }) => excerpt.cut),
        versionNumber:
          content.state === "absent" ? null : content.versionNumber,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "none",
  targets: (request) => ({ companyId: request.companyId, roleId: null }),
  tier: "read",
  toModel: project,
  version: 1,
});
