import {
  clearResolvedPendingQuestion,
  memberMessageContains,
  saveSourcingBrief,
  sourcingBriefChanges,
  textMentionsEducation,
  withCurrentRoleBrainVersion,
} from "@provena/application";
import {
  sourcingBriefMaximumCitations,
  sourcingBriefPendingItemKeys,
  toolResultDataSchemas,
  type SourcingBrief,
} from "@provena/contracts";
import {
  sourcingBriefItemKeys,
  sourcingBriefRoleBrainSectionsByItem,
  sourcingBriefSources,
} from "@provena/domain";
import { z } from "zod";

import { defineAgentTool } from "../runner.ts";
import {
  answerFieldsText,
  answerFor,
  briefAnswerFields,
} from "./brief-answer-fields.ts";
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

const change = z.strictObject({
  answer: briefAnswerFields.nullable(),
  educationRequiredBy: z
    .enum(["member", "not_required", "role_brain"])
    .nullable(),
  item: z.enum(sourcingBriefItemKeys),
  origin: z.enum(sourcingBriefSources),
  roleBrainCitations: z
    .array(
      z.strictObject({
        ordinal: z.number().int().min(0),
        section: z.string(),
      }),
    )
    .min(1)
    .max(sourcingBriefMaximumCitations)
    .nullable(),
  roleBrainOrdinal: z.number().int().min(0).max(200).nullable(),
  status: z.enum(["answered", "open", "skipped", "unknown"]),
});
type Change = z.infer<typeof change>;

const input = z.strictObject({
  changes: z.array(change).min(1).max(maximumChanges),
  expectedVersion: z.number().int().min(0).max(100_000),
  roleId: z.uuid(),
});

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

/**
 * Words that introduce an example of a kind of company. A "like" after a
 * pronoun or "would" is a wish ("I'd like Ramp"), not an example.
 */
const examplePrefixPattern =
  /(?:\bsuch as\b|\be\.g\.|\bfor (?:example|instance)\b|\bsimilar to\b|(?<!\b(?:i|we|you|they|would|i'd|we'd|you'd|they'd)\s)\blike\b)[^.;!?\n]*$/u;
/** Words after a company that make it one of a kind ("Ramp or other startups"). */
const exampleSuffixPattern =
  /^[^.;!?\n]*?\b(?:(?:or|and) (?:other|similar)|etc)\b/u;
/** How far around a company name the words above are read. */
const exampleWindow = 40;

/**
 * Whether the Member's message names any of these companies as an example of a
 * kind ("a startup like Ramp or Rippling or other high-growth startups") rather
 * than as the companies to search. Target companies are a hard filter on the
 * employer, so an example recorded there hides everyone who works anywhere else.
 */
function companiesNamedAsExamples(
  memberMessage: string,
  names: readonly string[],
): boolean {
  // A typed apostrophe is often the curly one ("I’d like").
  const message = memberMessage
    .normalize("NFC")
    .toLowerCase()
    .replaceAll("\u2019", "'");
  return names.some((name) => {
    const needle = name.normalize("NFC").toLowerCase().trim();
    if (needle === "") return false;
    for (
      let index = message.indexOf(needle);
      index !== -1;
      index = message.indexOf(needle, index + needle.length)
    ) {
      const before = message.slice(Math.max(0, index - exampleWindow), index);
      const after = message.slice(
        index + needle.length,
        index + needle.length + exampleWindow,
      );
      if (
        examplePrefixPattern.test(before) ||
        exampleSuffixPattern.test(after)
      ) {
        return true;
      }
    }
    return false;
  });
}

/** True when the change's answer lists a must-have the Role Brain supplied. */
function hasRoleBrainMustHave(entry: Change): boolean {
  return (
    entry.item === "must_haves" &&
    (entry.answer?.mustHaves ?? []).some(
      (mustHave) => mustHave.origin === "role_brain",
    )
  );
}

/**
 * One change on a brief. The `brief` it is given is never modified.
 * `roleBrainVersionId` is the Role Brain version that is current now; a
 * citation names it, and the tool, not the model, writes it.
 */
function applyChange(
  brief: SourcingBrief,
  entry: Change,
  roleBrainVersionId: string | null,
  memberMessage: string | null,
  /** The version this request read. The guards on the Member's input look here, never at `brief`, which earlier changes of the same request have already moved. */
  readBrief: SourcingBrief,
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
  // Lines of the Role Brain are cited by the answer they support: one the Role
  // Brain gave, or a must-have list that includes a Role Brain line.
  const citations = entry.roleBrainCitations ?? [];
  const citing = citations.length > 0;
  if (
    citing &&
    entry.origin !== "role_brain" &&
    !(entry.status === "answered" && hasRoleBrainMustHave(entry))
  ) {
    return { ok: false, reason: "role_brain_citations_not_allowed" };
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
  // A Member's answer or skip is recorded from the Member's message of this
  // turn. The Role Brain fills what it can with the lines it read; the job
  // description, the Company Brain and the agent's own guesses go on a
  // question card for the Member to confirm.
  if (entry.status !== "open") {
    if (entry.origin === "agent" || entry.origin === "company_brain") {
      return { ok: false, reason: "member_answer_required" };
    }
    if (entry.origin === "member" && memberMessage === null) {
      return { ok: false, reason: "member_message_required" };
    }
  }
  if (entry.status === "answered" && entry.answer === null) {
    return { ok: false, reason: "answer_required" };
  }
  if (
    item === "target_companies" &&
    entry.status === "answered" &&
    entry.origin === "member" &&
    memberMessage !== null &&
    companiesNamedAsExamples(
      memberMessage,
      (entry.answer?.companies ?? []).map((company) => company.name),
    )
  ) {
    return { ok: false, reason: "named_as_examples_record_company_type" };
  }
  // Clearing what the Member gave is the Member's to ask for, so the agent
  // cannot reset it on its own and then fill it.
  if (entry.status === "open") {
    const given = readBrief.items[item];
    if (given.source === "member" && given.status !== "open") {
      if (entry.origin !== "member") {
        return { ok: false, reason: "member_answer_required" };
      }
      if (memberMessage === null) {
        return { ok: false, reason: "member_message_required" };
      }
    }
  }
  if (entry.origin === "role_brain" && entry.status !== "open") {
    if (entry.status !== "answered") {
      return { ok: false, reason: "role_brain_cannot_skip" };
    }
    if (!citing) return { ok: false, reason: "role_brain_citation_required" };
    // The Member's own words win, and a card the Member has yet to answer is
    // theirs to settle: the Role Brain does not fill either.
    // Both the version read and what this request has written so far: a
    // Member answer recorded earlier in the same request counts too.
    if (
      [readBrief.items[item], brief.items[item]].some(
        (given) => given.source === "member" && given.status !== "open",
      )
    ) {
      return { ok: false, reason: "member_answer_present" };
    }
    if (
      sourcingBriefPendingItemKeys(readBrief.pendingQuestion).includes(item)
    ) {
      return { ok: false, reason: "question_waiting_on_item" };
    }
  }
  let base = brief;
  if (citing) {
    if (entry.status !== "answered") {
      return { ok: false, reason: "role_brain_citations_not_allowed" };
    }
    if (roleBrainVersionId === null) {
      return { ok: false, reason: "role_brain_not_ready" };
    }
    // A line from a section that cannot support the item is refused here by
    // name, so the model reads the section it picked was wrong.
    const allowed: readonly string[] =
      sourcingBriefRoleBrainSectionsByItem[item];
    if (citations.some(({ section }) => !allowed.includes(section))) {
      return { ok: false, reason: "citation_section_mismatch" };
    }
    // A brief that already rests on another version through a citation keeps
    // its pin, so a citation of the current version cannot join it.
    base = withCurrentRoleBrainVersion(brief, roleBrainVersionId);
    if (base.roleBrainVersionId !== roleBrainVersionId) {
      return { ok: false, reason: "citation_wrong_version" };
    }
  }

  let requiredBecause = base.items.education.requiredBecause;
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
      citations: citations.map(({ ordinal, section }) => ({
        ordinal,
        roleBrainVersionId,
        section,
      })),
      skipReason: null,
      source: entry.origin,
      status: "answered",
    };
  } else if (entry.status === "skipped" || entry.status === "unknown") {
    stored = {
      answer: null,
      citations: [],
      skipReason: entry.status === "skipped" ? "no_preference" : "unknown",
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
    ...base,
    items: {
      ...base.items,
      [item]:
        item === "education"
          ? { ...(stored as object), requiredBecause }
          : stored,
    },
  } as SourcingBrief;
  return { brief: clearResolvedPendingQuestion(next), ok: true };
}

/**
 * Records answers in the brief of the Role in focus: the Member's, from their
 * message of this turn, and the Role Brain's, which cite the lines of the
 * approved version they read. It also records the education requirement a Role
 * Brain citation sets. It builds the whole next version from the stored one and
 * saves it as the agent's, so the database compares the version the agent read.
 * A company must be one a company_lookup in this chat returned; code refuses an
 * invented one, wording that asks for an age or a gender the Member did not
 * write, and a Role Brain answer whose citation does not check out.
 */
export const sourcingUpdateBrief = defineAgentTool({
  description: `Record answers in the Role's search brief. expectedVersion from sourcing_get_brief; up to 7 changes: item, status (open resets, skipped = no preference, unknown = not sure), origin, answer. All items are optional. Member answers and skips: origin member and their words from this turn. Role Brain answers: origin role_brain, status answered, roleBrainCitations [{section, ordinal}] from roles_get_brief. Item fields, the rest null: ${answerFieldsText}. compensation: Role default only. fundingStages: seed, series_a, growth, etc. any: true is an answer for every item but compensation and must_haves; for education, no requirement and no other field. Company ids: company_lookup. Age or gender wording, and educationRequiredBy member or not_required, need the Member's words. educationRequiredBy and roleBrainOrdinal: education only; role_brain needs roleBrainOrdinal, the requiring must-have.`,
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
        (entry.roleBrainCitations ?? []).length > 0 ||
        (entry.item === "education" &&
          entry.educationRequiredBy === "role_brain")
          ? await roleBrainVersionId()
          : null;
      const applied = applyChange(
        brief,
        entry,
        version,
        ctx.memberMessage,
        stored.brief,
      );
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
        ...briefData(
          request.roleId,
          {
            brief: saved.brief,
            briefId: saved.briefId,
            source: "agent",
            versionNumber: saved.versionNumber,
          },
          "approved",
        ),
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
  version: 2,
});
