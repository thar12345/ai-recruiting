import {
  memberMessageContains,
  saveSourcingBrief,
  sourcingBriefChanges,
  textMentionsEducation,
} from "@provena/application";
import {
  sourcingBriefCompanySchema,
  sourcingBriefDegreeLevels,
  sourcingBriefMaximumCountryCodes,
  sourcingBriefMaximumMustHaves,
  sourcingBriefMaximumPlaces,
  sourcingBriefMaximumTextLength,
  sourcingBriefPendingItemKeys,
  sourcingBriefSeniorityLevels,
  sourcingBriefWorkModes,
  sourcingBriefQuantifiers,
  toolResultDataSchemas,
  type SourcingBrief,
} from "@provena/contracts";
import {
  sourcingBriefV1ItemKeys,
  sourcingBriefSkipRefusal,
  sourcingBriefSources,
  type SourcingBriefV1ItemKey,
} from "@provena/domain";
import { z } from "zod";

import { defineAgentTool } from "../runner.ts";
import {
  briefData,
  briefSaveFailure,
  modelBrief,
  modelBriefOutput,
  readRoleBrainVersion,
  readStoredBrief,
} from "./brief-tool-data.ts";

const encoder = new TextEncoder();
/**
 * The stored copy of a tool's input is cut at 16 KiB, and a cut input is stored
 * as `{}`. Fifty companies in a change can exceed that, so the tool keeps the
 * whole request under this size itself.
 */
const maximumInputBytes = 14_000;
const maximumChanges = 7;

/**
 * One flat answer for every item: the model fills the fields its item uses and
 * leaves every other one null. A union would need `oneOf`, which strict
 * function schemas reject. The tool refuses a field the item does not use.
 */
const answer = z.strictObject({
  any: z.boolean().nullable(),
  companies: z.array(sourcingBriefCompanySchema).min(1).max(50).nullable(),
  countryCodes: z
    .array(z.string())
    .min(1)
    .max(sourcingBriefMaximumCountryCodes)
    .nullable(),
  currency: z.string().nullable(),
  degreeLevels: z
    .array(z.enum(sourcingBriefDegreeLevels))
    .min(1)
    .max(4)
    .nullable(),
  description: z.string().max(sourcingBriefMaximumTextLength).nullable(),
  fields: z.array(z.string()).min(1).max(10).nullable(),
  leadsTeam: z.boolean().nullable(),
  levels: z
    .array(z.enum(sourcingBriefSeniorityLevels))
    .min(1)
    .max(7)
    .nullable(),
  max: z.number().int().min(0).max(100_000_000).nullable(),
  maxYears: z.number().int().min(0).max(60).nullable(),
  min: z.number().int().min(0).max(100_000_000).nullable(),
  minYears: z.number().int().min(0).max(60).nullable(),
  mustHaves: z
    .array(
      z.strictObject({
        origin: z.enum(sourcingBriefSources),
        text: z.string().max(sourcingBriefMaximumTextLength),
      }),
    )
    .min(1)
    .max(sourcingBriefMaximumMustHaves)
    .nullable(),
  note: z.string().max(sourcingBriefMaximumTextLength).nullable(),
  places: z.array(z.string()).min(1).max(sourcingBriefMaximumPlaces).nullable(),
  quantifier: z.enum(sourcingBriefQuantifiers).nullable(),
  relocationOk: z.boolean().nullable(),
  schools: z.array(z.string()).min(1).max(10).nullable(),
  workMode: z.enum(sourcingBriefWorkModes).nullable(),
});
type Answer = z.infer<typeof answer>;

const change = z.strictObject({
  answer: answer.nullable(),
  educationRequiredBy: z
    .enum(["member", "not_required", "role_brain"])
    .nullable(),
  item: z.enum(sourcingBriefV1ItemKeys),
  origin: z.enum(sourcingBriefSources),
  roleBrainOrdinal: z.number().int().min(0).max(200).nullable(),
  status: z.enum(["answered", "open", "skipped"]),
});
type Change = z.infer<typeof change>;

const input = z.strictObject({
  changes: z.array(change).min(1).max(maximumChanges),
  expectedVersion: z.number().int().min(0).max(100_000),
  roleId: z.uuid(),
});

const fieldsByItem: Readonly<
  Record<SourcingBriefV1ItemKey, readonly (keyof Answer)[]>
> = {
  compensation: ["currency", "max", "min", "note"],
  education: ["any", "degreeLevels", "fields", "schools"],
  excluded_companies: ["any", "companies", "description", "quantifier"],
  location: ["any", "countryCodes", "places", "relocationOk", "workMode"],
  must_haves: ["mustHaves"],
  seniority: ["any", "leadsTeam", "levels", "maxYears", "minYears"],
  target_companies: ["any", "companies", "description", "quantifier"],
};

/** The fields each item takes, as the tool description tells the model. */
const answerFieldsText = Object.entries(fieldsByItem)
  .map(([item, fields]) => `${item} uses ${fields.join(", ")}`)
  .join("; ");

/**
 * What an item that takes `any` states when it is not "any", so `any: true`
 * must leave these null. It mirrors each item's answer schema, which refuses
 * the mix only as a generic invalid brief.
 */
const detailFieldsByItem: Readonly<
  Partial<Record<SourcingBriefV1ItemKey, readonly (keyof Answer)[]>>
> = {
  education: ["degreeLevels", "fields", "schools"],
  excluded_companies: ["companies", "description"],
  location: ["countryCodes", "places"],
  seniority: ["leadsTeam", "levels", "maxYears", "minYears"],
  target_companies: ["companies", "description"],
};

/** The item's own answer from the flat one, or why the flat one cannot be it. */
function answerFor(
  item: SourcingBriefV1ItemKey,
  flat: Answer,
):
  | Readonly<{ answer: unknown; ok: true }>
  | Readonly<{ ok: false; reason: string }> {
  // Compensation and must_haves are optional and have no "any": the Member's
  // "no preference" on them is a skip, so say that instead of a stray field.
  if (flat.any === true && !fieldsByItem[item].includes("any")) {
    return { ok: false, reason: "no_preference_is_a_skip" };
  }
  const allowed = new Set<string>(fieldsByItem[item]);
  const stray = (Object.keys(flat) as (keyof Answer)[]).some(
    (key) => flat[key] !== null && !allowed.has(key),
  );
  if (stray) return { ok: false, reason: "answer_field_not_for_item" };
  if (
    flat.any === true &&
    (detailFieldsByItem[item] ?? []).some((key) => flat[key] !== null)
  ) {
    return { ok: false, reason: "any_with_details" };
  }
  switch (item) {
    case "target_companies":
    case "excluded_companies":
      return {
        answer: {
          any: flat.any ?? false,
          companies: flat.companies ?? [],
          description: flat.description,
          quantifier: flat.quantifier ?? "any",
        },
        ok: true,
      };
    case "location":
      return {
        answer: {
          any: flat.any ?? false,
          countryCodes: flat.countryCodes ?? [],
          places: flat.places ?? [],
          relocationOk: flat.relocationOk,
          workMode: flat.workMode ?? "any",
        },
        ok: true,
      };
    case "seniority":
      return {
        answer: {
          any: flat.any ?? false,
          leadsTeam: flat.leadsTeam,
          levels: flat.levels ?? [],
          maxYears: flat.maxYears,
          minYears: flat.minYears,
        },
        ok: true,
      };
    case "education":
      // `any: true` leaves every list null, so it records no requirement.
      return {
        answer: {
          degreeLevels: flat.degreeLevels ?? [],
          fields: flat.fields ?? [],
          schools: flat.schools ?? [],
        },
        ok: true,
      };
    case "compensation":
      return {
        answer: {
          currency: flat.currency,
          max: flat.max,
          min: flat.min,
          note: flat.note,
        },
        ok: true,
      };
    case "must_haves":
      return { answer: { mustHaves: flat.mustHaves ?? [] }, ok: true };
  }
}

type Applied =
  | Readonly<{ brief: SourcingBrief; ok: true }>
  | Readonly<{ ok: false; reason: string }>;

/**
 * `textMentionsEducation` reads a Role Brain must-have and so lists only degree
 * wording. A Member's card answer such as "Education: no preference" names the
 * item itself, which also counts as mentioning education here.
 */
const educationItemWordPattern = /\b(?:education|educational|schools?)\b/iu;

/**
 * Whether the Member's message of this turn carries an education change the
 * writer claims is theirs: it must mention education, and any school or field
 * the change names must appear in it.
 */
function educationIsFromMember(
  entry: Change,
  memberMessage: string | null,
): boolean {
  if (
    memberMessage === null ||
    !(
      textMentionsEducation(memberMessage) ||
      educationItemWordPattern.test(memberMessage.normalize("NFC"))
    )
  ) {
    return false;
  }
  const named = [
    ...(entry.answer?.schools ?? []),
    ...(entry.answer?.fields ?? []),
  ];
  return named.every((text) => memberMessageContains(memberMessage, text));
}

/** One change on a brief. The `brief` it is given is never modified. */
function applyChange(
  brief: SourcingBrief,
  entry: Change,
  roleBrainVersionId: string | null,
  memberMessage: string | null,
): Applied {
  const { item } = entry;
  // Only education records why it is required, so a Role Brain citation on any
  // other item is refused by name: the model can drop it and retry.
  if (item !== "education") {
    if (entry.educationRequiredBy !== null) {
      return { ok: false, reason: "education_required_by_only_for_education" };
    }
    if (entry.roleBrainOrdinal !== null) {
      return { ok: false, reason: "role_brain_ordinal_only_for_education" };
    }
  }
  if (entry.status !== "answered" && entry.answer !== null) {
    return { ok: false, reason: "answer_not_allowed" };
  }
  if (
    item === "education" &&
    entry.origin === "member" &&
    entry.status === "answered" &&
    (entry.educationRequiredBy === null ||
      entry.educationRequiredBy === "role_brain") &&
    !educationIsFromMember(entry, memberMessage)
  ) {
    return { ok: false, reason: "member_words_required" };
  }
  // An answer or a skip is the Member's to give. What a Brain or the job
  // description suggests is offered on a question card for the Member to
  // confirm, so the agent records only what a Member's message of this turn
  // says, never a Brain's answer on its own say-so.
  if (entry.status !== "open") {
    if (entry.origin !== "member") {
      return { ok: false, reason: "member_answer_required" };
    }
    if (memberMessage === null) {
      return { ok: false, reason: "member_message_required" };
    }
  }
  if (entry.status === "answered" && entry.answer === null) {
    return { ok: false, reason: "answer_required" };
  }

  let requiredBecause = brief.items.education.requiredBecause;
  if (item === "education" && entry.educationRequiredBy !== null) {
    if (entry.educationRequiredBy === "role_brain") {
      if (entry.roleBrainOrdinal === null || roleBrainVersionId === null) {
        return { ok: false, reason: "education_citation_missing" };
      }
      requiredBecause = {
        kind: "role_brain",
        ordinal: entry.roleBrainOrdinal,
        roleBrainVersionId,
      };
    } else {
      // Only the Member makes education required on their own say-so, or
      // drops a requirement a Role Brain item set, so the agent cannot.
      if (entry.origin !== "member") {
        return { ok: false, reason: "member_origin_required" };
      }
      if (!educationIsFromMember(entry, memberMessage)) {
        return { ok: false, reason: "member_words_required" };
      }
      requiredBecause =
        entry.educationRequiredBy === "member" ? { kind: "member" } : null;
    }
  } else if (entry.roleBrainOrdinal !== null) {
    return { ok: false, reason: "role_brain_ordinal_without_requirement" };
  }

  if (entry.status === "skipped") {
    const probe = {
      ...brief,
      items: {
        ...brief.items,
        education: { ...brief.items.education, requiredBecause },
      },
    };
    if (sourcingBriefSkipRefusal(probe, item) !== null) {
      return { ok: false, reason: "required_item_cannot_be_skipped" };
    }
  }

  let stored: unknown;
  if (entry.status === "answered") {
    const built = answerFor(item, entry.answer!);
    if (!built.ok) return built;
    if (
      item === "education" &&
      requiredBecause !== null &&
      Object.values(built.answer as Record<string, readonly unknown[]>).every(
        (list) => list.length === 0,
      )
    ) {
      // A required education names a degree, field or school; "no requirement"
      // is educationRequiredBy not_required.
      return { ok: false, reason: "required_education_needs_details" };
    }
    stored = {
      answer: built.answer,
      citations: [],
      skipReason: null,
      source: entry.origin,
      status: "answered",
    };
  } else if (entry.status === "skipped") {
    stored = {
      answer: null,
      citations: [],
      skipReason: "no_preference",
      source: entry.origin,
      status: "skipped",
    };
  } else {
    stored = {
      answer: null,
      citations: [],
      skipReason: null,
      source: null,
      status: "open",
    };
  }
  const next = {
    ...brief,
    items: {
      ...brief.items,
      [item]:
        item === "education"
          ? { ...(stored as object), requiredBecause }
          : stored,
    },
  } as SourcingBrief;
  const resolved = entry.status !== "open";
  return {
    brief:
      resolved &&
      sourcingBriefPendingItemKeys(next.pendingQuestion).includes(item)
        ? { ...next, pendingQuestion: null }
        : next,
    ok: true,
  };
}

/**
 * Records the Member's answers in the brief of the Role in focus, and the
 * education requirement a Role Brain citation sets. It builds the whole next
 * version from the stored one and saves it as the agent's, so the database
 * compares the version the agent read. A company must be one a company_lookup in this chat returned;
 * code refuses an invented one, wording that asks for an age or a gender the
 * Member did not write, and a skip of a required item.
 */
export const sourcingUpdateBrief = defineAgentTool({
  description: `Record the Member's answers in the Role's search brief. Pass expectedVersion from sourcing_get_brief; up to 7 changes: item, status (open resets), origin and the answer. An answered or skipped item needs origin member and the Member's words from this turn; never record what a Brain or the job description says until the Member confirms it on a question card. Set only the item's own answer fields, the rest null: ${answerFieldsText}. any: true is an answer; for education it means no education requirement and takes no other field. compensation and must_haves have no any: their "no preference" is status skipped. Company ids: company_lookup. Required items cannot be skipped. Age or gender wording and educationRequiredBy member or not_required need the Member's words from this turn. educationRequiredBy and roleBrainOrdinal belong to the education item only and stay null on every other item; educationRequiredBy role_brain needs roleBrainOrdinal, the Role Brain item that requires education.`,
  gates: [],
  input,
  modelOutput: modelBriefOutput,
  name: "sourcing_update_brief",
  output: toolResultDataSchemas.sourcing_brief,
  personalData: "none",
  resultKind: "sourcing_brief",
  run: async (ctx, request) => {
    if (encoder.encode(JSON.stringify(request)).length > maximumInputBytes) {
      return {
        code: "invalid_input",
        reason: "request_too_large",
        status: "refused",
      };
    }
    let roleBrainVersion: Promise<string | null> | undefined;
    const roleBrainVersionId = () =>
      (roleBrainVersion ??= readRoleBrainVersion(ctx, request.roleId).then(
        (role) => (role.ok ? role.brief.roleBrain.versionId : null),
      ));

    const read = await readStoredBrief(ctx, request.roleId, roleBrainVersionId);
    if (!read.ok) return read.failure;
    const { stored } = read;
    if (stored.versionNumber !== request.expectedVersion) {
      return briefSaveFailure(request.roleId, request.expectedVersion, {
        code: "sourcing_brief_conflict",
        currentVersion: stored.versionNumber,
      });
    }

    let brief = stored.brief;
    for (const entry of request.changes) {
      const version =
        entry.item === "education" && entry.educationRequiredBy === "role_brain"
          ? await roleBrainVersionId()
          : null;
      const applied = applyChange(brief, entry, version, ctx.memberMessage);
      if (!applied.ok) {
        return {
          code: "invalid_input",
          reason: applied.reason,
          status: "refused",
        };
      }
      brief = applied.brief;
    }

    const saved = await saveSourcingBrief(ctx.ports, {
      ...ctx.actor,
      briefJson: brief,
      conversationId: ctx.agent.conversationId,
      correlationId: ctx.correlationId,
      expectedVersion: request.expectedVersion,
      memberMessage: ctx.memberMessage,
      roleId: request.roleId,
      source: "agent",
      toolCallId: ctx.agent.toolCallId,
    });
    if (!saved.ok) {
      return briefSaveFailure(
        request.roleId,
        request.expectedVersion,
        saved.error,
      );
    }
    // An answer the Member had already given that this save changed, for the
    // card to show before and after; null while the brief is still being
    // answered, and for a save that stored nothing new.
    const change = sourcingBriefChanges(stored.brief, saved.brief, {
      fromVersion: stored.versionNumber,
      toVersion: saved.versionNumber,
    });
    return {
      data: {
        ...briefData(request.roleId, {
          brief: saved.brief,
          briefId: saved.briefId,
          source: "agent",
          versionNumber: saved.versionNumber,
        }),
        ...(change === null ? {} : { change }),
      },
      replayed: saved.outcome === "unchanged",
      status: "ok",
    };
  },
  scope: "role",
  targets: (request) => ({ companyId: null, roleId: request.roleId }),
  tier: "internal_edit",
  toModel: modelBrief,
  version: 1,
});
