import { sourcingCompensationPolicySchema } from "./sourcing-compensation.ts";

import {
  candidateReviewStandardReasonCodes,
  companyBrainSections,
  roleDashboardFilters,
  roleLifecycleStatuses,
  sourcingBriefItemKeys,
  sourcingBriefReadinessBlockers,
  sourcingBriefV1ItemKeys,
} from "@provena/domain";
import { z } from "zod";

import {
  agentCompanyLookupCompanySchema,
  agentCompanyLookupMaximumResults,
} from "./agent-company-lookup.ts";
import {
  sourcingBriefChangeSchema,
  sourcingBriefEducationAnswerSchema,
  sourcingBriefLocationAnswerSchema,
  sourcingBriefQuantifiers,
  sourcingBriefSeniorityAnswerSchema,
  sourcingBriefStoredSchema,
  sourcingQuestionResultCardSchema,
} from "./sourcing-brief.ts";
import {
  candidateDecisionBatchDecisions,
  candidateDecisionBatchMaximumItems,
  candidateDecisionBatchReasonCodeSchema,
} from "./candidate-decision-batch.ts";
import { sourcingQueryPlanMaximumVariants } from "./sourcing-checklist.ts";
import {
  sourcingPromptTextMaximumLength,
  sourcingProposalMaximumAdditions,
  validateProposalAdditions,
} from "./sourcing-chat-components.ts";

/**
 * The closed set of result kinds an agent tool can declare. The chat renderer
 * matches a tool result to a component by this token, so adding a kind without
 * a component must fail to compile there.
 */
export const toolResultKinds = Object.freeze([
  "member_identity",
  "company_list",
  "company_detail",
  "company_brain",
  "role_list",
  "role_choice",
  "role_draft",
  "role_detail",
  "conversation_focus",
  "conversation_title",
  "sourcing_run_proposal",
  "role_brief",
  "sourcing_pack_list",
  "sourcing_pack",
  "sourcing_brief",
  "sourcing_question",
  "sourcing_run_verdicts",
  "company_lookup_results",
  "candidate_profile",
  "sourcing_search_proposal",
  "sourcing_find_more_proposal",
  "sourcing_feedback",
  "candidate_decision_proposal",
  "role_activation_proposal",
  "role_archive_proposal",
  "company_create_proposal",
  "role_transcript_request",
] as const);

export type ToolResultKind = (typeof toolResultKinds)[number];

export function isToolResultKind(value: string): value is ToolResultKind {
  return (toolResultKinds as readonly string[]).includes(value);
}

export const toolRefusalCodes = Object.freeze([
  "invalid_input",
  "actor_forbidden",
  "not_found",
  "scope_mismatch",
  "gate_closed",
  "state_conflict",
  "suppressed",
  "idempotency_conflict",
  "limit_reached",
  "not_allowed",
] as const);
export type ToolRefusalCode = (typeof toolRefusalCodes)[number];

export type ConflictRef = Readonly<{
  currentLockVersion: string | null;
  expectedLockVersion: string;
  resourceId: string;
  resourceType: string;
}>;

/**
 * The envelope every agent tool returns and the chat renders. A `refused`
 * reason is a lowercase token from the command, never free text.
 */
export type ToolResult<O> =
  | Readonly<{ data: O; replayed: boolean; status: "ok" }>
  | Readonly<{ data: O; proposalId: string; status: "proposed" }>
  | Readonly<{
      reason: "lock_conflict" | "stale_version";
      resource: ConflictRef;
      status: "conflict";
    }>
  | Readonly<{
      code: ToolRefusalCode;
      reason: string;
      status: "refused";
    }>
  | Readonly<{
      reason: string;
      retryable: boolean;
      status: "unavailable";
    }>;

/**
 * How well one requirement is met: the three words the chat uses. Met is a
 * requirement the evidence settles, Not confirmed one nobody could settle, and
 * Short one the person came close to or missed.
 */
export const sourcingRequirementVerdicts = Object.freeze([
  "met",
  "not_confirmed",
  "short",
] as const);
export type SourcingRequirementVerdict =
  (typeof sourcingRequirementVerdicts)[number];

/** A pack carries at most this many requirements, as a checklist spec does. */
const packRequirementMaximum = 12;
/** Candidates of one band a pack carries. */
const packBandCandidateMaximum = 50;
const briefItemMaximum = 80;
/** A Company Brain holds at most 10 items in each of its 9 sections. */
const companyBrainItemMaximum = 90;
const briefItemTextMaximum = 600;
const briefJobDescriptionTextMaximum = 8_000;

const packRunStatuses = Object.freeze([
  "queued",
  "running",
  "evaluating",
  "partially_completed",
  "completed",
  "failed",
] as const);

const verdict = z.enum(sourcingRequirementVerdicts);
const candidateBand = z.enum(["match", "near_miss"]);
const isoInstant = z.iso.datetime({ offset: true });

const packRequirement = z.strictObject({
  id: z.string().min(1).max(64),
  label: z.string().max(200),
  protected: z.boolean(),
});

/**
 * A candidate of a pack: ids, initials, band and a verdict per requirement, in
 * the pack's requirement order. No name, no profile text and no evidence.
 */
const packCandidate = z.strictObject({
  band: candidateBand,
  candidateId: z.guid(),
  initials: z.string().min(1).max(8),
  personId: z.guid(),
  verdicts: z.array(verdict).max(packRequirementMaximum),
});

const briefItem = z.strictObject({
  /** The item's place within its section of the version, which a brief answer cites. Absent in results stored before PRO-604. */
  ordinal: z.int().min(0).optional(),
  section: z.string().max(64),
  text: z.string().max(briefItemTextMaximum),
});

const briefBrainBase = {
  itemCount: z.int().min(0),
  items: z.array(briefItem).max(briefItemMaximum),
  /**
   * True when `items` is not the whole Brain: some items were left out or cut
   * to keep the stored result small, or none were asked for.
   */
  truncated: z.boolean(),
  versionNumber: z.int().min(1).nullable(),
};

/** The most bytes a proposal's card data takes: the database's limit on its display. */
const searchProposalMaximumBytes = 16_384;
/** The most characters of one query variant the card shows. */
export const sourcingSearchProposalMaximumQueryLength = 240;
/** The most company names a card names for one list; the rest are counted. */
const searchProposalNamedCompanies = 3;
const searchProposalEncoder = new TextEncoder();

/** One list of companies as the proposal card says it: a few names and the count. */
const searchProposalCompanies = z.strictObject({
  any: z.boolean(),
  description: z.string().min(1).max(300).nullable(),
  names: z.array(z.string().min(1).max(100)).max(searchProposalNamedCompanies),
  quantifier: z.enum(sourcingBriefQuantifiers),
  total: z.int().min(0).max(50),
});

/** Who wrote a part of a search prompt, when it is not the Member's own words. */
export const searchPromptSources = ["inferred", "role_brain"] as const;

/**
 * A character range of the prompt text the Member did not write, in UTF-16
 * code units: the unit `String.prototype.slice` and the web's rendering count
 * in. `inferred` is what the agent added; `role_brain` is what the Role Brain
 * already said.
 */
export const searchPromptAdditionSchema = z.strictObject({
  end: z.int().min(0),
  source: z.enum(searchPromptSources),
  start: z.int().min(0),
});

export type SearchPromptAddition = z.infer<typeof searchPromptAdditionSchema>;

const searchProposalFields = {
  companyName: z.string(),
  costCapMicroUsd: z.int().min(0),
  expiresAt: z.iso.datetime({ offset: true }),
  proposalId: z.guid(),
  requestedMatchCount: z.int().min(1),
  roleId: z.guid(),
  roleTitle: z.string(),
};

function searchProposalFitsItsCard(proposal: object): boolean {
  return (
    searchProposalEncoder.encode(JSON.stringify(proposal)).length <=
    searchProposalMaximumBytes
  );
}

const searchProposalTooLarge = {
  message: "The proposal is too large for its card.",
};

/**
 * The paid search the agent proposes for a ready brief, as a prompt in the
 * Member's words: the text, and which ranges of it the agent added or the Role
 * Brain supplied. The search lines sent to the provider are not part of it.
 * Nothing runs until the Member approves the card.
 */
const sourcingSearchProposalDataObject = z.strictObject({
  ...searchProposalFields,
  compensationPolicy: sourcingCompensationPolicySchema.nullable().default(null),
  prompt: z
    .strictObject({
      additions: z
        .array(searchPromptAdditionSchema)
        .max(sourcingProposalMaximumAdditions),
      promptText: z
        .string()
        .min(1)
        .max(sourcingPromptTextMaximumLength)
        .refine((value) => value.trim().length > 0, {
          message: "The prompt text must not be blank.",
        }),
    })
    .superRefine(validateProposalAdditions),
});

export const sourcingSearchProposalDataSchema =
  sourcingSearchProposalDataObject.refine(
    searchProposalFitsItsCard,
    searchProposalTooLarge,
  );
const priorPromptSourcingSearchProposalDataSchema =
  sourcingSearchProposalDataObject
    .omit({ compensationPolicy: true })
    .refine(searchProposalFitsItsCard, searchProposalTooLarge);

/**
 * The search proposal as it was stored before it carried a prompt: the brief
 * lines and the search lines. Rows written then still read, and render without
 * a prompt.
 */
const legacySourcingSearchProposalDataSchema = z
  .strictObject({
    brief: z.strictObject({
      education: sourcingBriefEducationAnswerSchema.nullable(),
      educationRequired: z.boolean(),
      excludedCompanies: searchProposalCompanies,
      location: sourcingBriefLocationAnswerSchema,
      mustHaves: z.array(z.string().min(1).max(200)).max(10),
      seniority: sourcingBriefSeniorityAnswerSchema,
      targetCompanies: searchProposalCompanies,
      versionNumber: z.int().min(1),
    }),
    ...searchProposalFields,
    searches: z
      .array(
        z.strictObject({
          numResults: z.int().min(1).max(100),
          query: z
            .string()
            .min(1)
            .max(sourcingSearchProposalMaximumQueryLength),
        }),
      )
      .min(1)
      .max(sourcingQueryPlanMaximumVariants),
  })
  .refine(searchProposalFitsItsCard, searchProposalTooLarge);

const storedSourcingSearchProposalDataSchema = z.union([
  sourcingSearchProposalDataSchema,
  priorPromptSourcingSearchProposalDataSchema,
  legacySourcingSearchProposalDataSchema,
]);

/**
 * How many decisions came from each way of deciding. A decision the agent
 * proposed for several candidates at once and the Member confirmed counts in
 * `agentBatch`; a decision made one candidate at a time counts in `oneByOne`.
 * They are reported apart so a bulk confirmation does not read as many
 * separate judgements.
 */
const feedbackCounts = z.strictObject({
  agentBatch: z.int().min(0),
  oneByOne: z.int().min(0),
});

const feedbackBrainReasonTextMaximum = 200;

const company = z.strictObject({
  companyId: z.guid(),
  name: z.string(),
  slug: z.string(),
});

const roleCounts = z.strictObject({
  active: z.int().min(0),
  archived: z.int().min(0),
  draft: z.int().min(0),
});

const roleChoiceMaximum = 50;

const roleSetup = z.strictObject({
  hiringManagerConfigured: z.boolean(),
  jobDescription: z
    .strictObject({
      sourceKind: z.enum(["pasted_text", "uploaded_file", "url"]),
      versionId: z.guid(),
    })
    .nullable(),
  schedulingConfigured: z.boolean(),
  slackChannelConfigured: z.boolean(),
  weeklyApprovalTarget: z.int().min(0),
});

/**
 * One question about one brief item, the form the ask tool returns.
 * `suggestions` are labels the agent proposes; one that names a company carries
 * the provider id of a company a lookup in this chat returned.
 */
export const sourcingQuestionItemResultSchema = z.strictObject({
  itemKey: z.enum(sourcingBriefV1ItemKeys),
  progress: z.strictObject({
    aboutTotal: z.int().min(0),
    questionNumber: z.int().min(0),
  }),
  required: z.boolean(),
  roleId: z.guid(),
  skippable: z.boolean(),
  suggestions: z
    .array(
      z.strictObject({
        label: z.string().min(1).max(100),
        providerCompanyId: z.string().min(1).max(64).nullable(),
      }),
    )
    .max(6),
  toolCallId: z.guid(),
  versionNumber: z.int().min(1),
  whyAsking: z.string().min(1).max(160),
});

/**
 * A card of one to three questions, each about a different item with its
 * options, its recommended answer and where the recommendation came from.
 * `toolCallId` names the call that asked it, so the card knows whether it is
 * the question the brief is waiting on.
 */
export const sourcingQuestionCardResultSchema = z.strictObject({
  kind: z.literal("card"),
  questions: sourcingQuestionResultCardSchema,
  roleId: z.guid(),
  toolCallId: z.guid(),
  versionNumber: z.int().min(1),
});

/**
 * What each result kind carries for the chat UI. The agent tools use these as
 * their `output` schema, so the tool and the renderer cannot drift.
 */
export const toolResultDataSchemas = Object.freeze({
  /** The focus a chat now has, with the names the header and the reply use. */
  conversation_focus: z.strictObject({
    companyId: z.guid().nullable(),
    companyName: z.string().nullable(),
    roleId: z.guid().nullable(),
    roleTitle: z.string().nullable(),
  }),
  /** The chat's title after a rename; not applied when the Member's own title stands. */
  conversation_title: z.strictObject({
    applied: z.boolean(),
    title: z.string().min(1),
  }),
  candidate_profile: z.strictObject({
    band: candidateBand,
    candidateId: z.guid(),
    currentCompanyName: z.string().max(300).nullable(),
    currentTitle: z.string().max(300).nullable(),
    fullName: z.string().min(1).max(300),
    headline: z.string().max(500).nullable(),
    location: z.string().max(300).nullable(),
    monthsInCurrentRole: z.int().min(0).max(1_200).nullable(),
    packId: z.guid(),
    personId: z.guid(),
    requirements: z
      .array(
        z.strictObject({
          ...packRequirement.shape,
          explanation: z.string().max(400).nullable(),
          verdict,
        }),
      )
      .max(packRequirementMaximum),
    roleId: z.guid(),
    threadId: z.guid(),
    yearsOfExperience: z.int().min(0).max(100).nullable(),
  }),
  company_detail: z.strictObject({
    companyId: z.guid(),
    logoVersion: z.string().nullable(),
    name: z.string(),
    primaryDomain: z.string().nullable(),
    roleCounts,
    slug: z.string(),
  }),
  /**
   * What a Company's Brain holds, read without a Role: its state, how many
   * items each section has and masked item text. It carries no source, item id
   * or stable key. `items` is the text the model asked for, or none when the
   * Company has no Brain.
   */
  company_brain: z.strictObject({
    company,
    contentState: z.enum([
      "absent",
      "completed",
      "empty",
      "legacy_unverified",
      "partial",
    ]),
    itemCount: z.int().min(0).max(companyBrainItemMaximum),
    items: z
      .array(
        z.strictObject({
          section: z.enum(companyBrainSections),
          text: z.string().max(briefItemTextMaximum),
        }),
      )
      .max(companyBrainItemMaximum),
    research: z.enum([
      "dead_lettered",
      "failed",
      "idle",
      "not_started",
      "pending",
      "processing",
      "retrying",
      "stale",
    ]),
    /** The one section whose text the model asked for, or null for a summary. */
    section: z.enum(companyBrainSections).nullable(),
    sections: z
      .array(
        z.strictObject({
          coverage: z.enum(["supported", "unknown"]),
          itemCount: z.int().min(0).max(10),
          section: z.enum(companyBrainSections),
        }),
      )
      .max(companyBrainSections.length),
    /**
     * True when `items` is not every item asked for: the whole Brain in a
     * summary, the one section when `section` is set. Items left out, or text
     * cut, to keep the result small count.
     */
    truncated: z.boolean(),
    versionNumber: z.int().min(1).nullable(),
  }),
  company_list: z.strictObject({
    companies: z.array(
      z.strictObject({
        companyId: z.guid(),
        logoVersion: z.string().nullable(),
        name: z.string(),
        primaryDomain: z.string().nullable(),
        slug: z.string(),
      }),
    ),
  }),
  /**
   * A paid sourcing search the agent proposes for a Role's saved, approved
   * search. Nothing runs until the Member confirms the card.
   */
  sourcing_run_proposal: z.strictObject({
    companyName: z.string(),
    costCapMicroUsd: z.int().min(0),
    expiresAt: z.iso.datetime({ offset: true }),
    proposalId: z.guid(),
    requestedMatchCount: z.int().min(1),
    roleId: z.guid(),
    roleTitle: z.string(),
    thread: z.strictObject({
      number: z.int().min(1),
      title: z.string().nullable(),
    }),
    versionNumber: z.int().min(1),
  }),
  sourcing_search_proposal: storedSourcingSearchProposalDataSchema,
  /**
   * The paid continuation of a search the agent proposes: the next searches of
   * the same plan, as a new pack that carries the pack it continues. Nothing
   * runs until the Member confirms the card.
   */
  sourcing_find_more_proposal: z.strictObject({
    compensationPolicy: sourcingCompensationPolicySchema
      .nullable()
      .default(null),
    briefVersionNumber: z.int().min(1),
    companyName: z.string(),
    costCapMicroUsd: z.int().min(0),
    expiresAt: z.iso.datetime({ offset: true }),
    pack: z.strictObject({
      matches: z.int().min(0),
      nearMisses: z.int().min(0),
      packId: z.guid(),
      runNumber: z.int().min(1),
      threadNumber: z.int().min(1),
    }),
    proposalId: z.guid(),
    requestedMatchCount: z.int().min(1),
    roleId: z.guid(),
    roleTitle: z.string(),
  }),
  /**
   * The activation of a draft Role the agent proposes. The card shows the Role,
   * its Company and the time zone activation will store, so confirming it is
   * the review of that zone. Nothing changes until the Member confirms.
   */
  role_activation_proposal: z.strictObject({
    companyName: z.string(),
    expiresAt: z.iso.datetime({ offset: true }),
    proposalId: z.guid(),
    roleId: z.guid(),
    roleTitle: z.string(),
    timeZone: z.string().min(1).max(255),
    /** Whether the zone is the Role's own or the one the Member named. */
    timeZoneSource: z.enum(["role", "member"]),
  }),
  /**
   * The archiving of a Role the agent proposes. Archiving is permanent: the
   * card says so before the Member confirms, and nothing changes until then.
   */
  role_archive_proposal: z.strictObject({
    companyName: z.string(),
    expiresAt: z.iso.datetime({ offset: true }),
    proposalId: z.guid(),
    roleId: z.guid(),
    roleStatus: z.enum(["draft", "active", "paused"]),
    roleTitle: z.string(),
  }),
  /**
   * The reasons the Member gave for the rejections of a search's pack and the
   * packs it continued, as counts. A standard reason carries the brief item it
   * points at and the way that answer leans. A Role Brain reason carries the
   * Brain's own text. Custom wording and notes are Member-written and about a
   * candidate, so only their count is reported. A rejection can cite several
   * reasons and counts once for each, so the reason counts can total more than
   * `decided.rejected`; no single reason exceeds it.
   */
  sourcing_feedback: z.strictObject({
    brainReasons: z
      .array(
        z.strictObject({
          counts: feedbackCounts,
          itemId: z.guid(),
          text: z.string().min(1).max(feedbackBrainReasonTextMaximum),
        }),
      )
      .max(10),
    customCounts: feedbackCounts,
    decided: z.strictObject({
      approved: feedbackCounts,
      rejected: feedbackCounts,
    }),
    packId: z.guid(),
    roleId: z.guid(),
    runCount: z.int().min(1),
    standardReasons: z
      .array(
        z.strictObject({
          briefItem: z.enum(sourcingBriefV1ItemKeys),
          code: z.enum(candidateReviewStandardReasonCodes),
          counts: feedbackCounts,
          direction: z.enum(["higher", "lower"]).nullable(),
        }),
      )
      .max(candidateReviewStandardReasonCodes.length),
  }),
  /**
   * A batch of approvals or rejections the agent proposes for a pack: who, what
   * and why, and how many were left out and why. Nothing is decided until the
   * Member confirms the card, and each person can be removed first. The reason
   * is one catalogue reason for the whole batch; the card words it. `items` are
   * the people the proposal's payload carries, in the payload's order, each
   * under the key the proposal gave them.
   */
  candidate_decision_proposal: z.strictObject({
    companyName: z.string(),
    decision: z.enum(candidateDecisionBatchDecisions),
    expiresAt: z.iso.datetime({ offset: true }),
    items: z
      .array(
        z.strictObject({
          band: candidateBand,
          currentCompanyName: z.string().max(120).nullable(),
          currentTitle: z.string().max(120).nullable(),
          fullName: z.string().min(1).max(120),
          key: z.string().regex(/^[a-z0-9_-]{1,64}$/u),
          personId: z.guid(),
          resultId: z.guid(),
          /** Labels of the requirements the person is short on. */
          shortOn: z.array(z.string().max(60)).max(8),
        }),
      )
      .min(1)
      .max(candidateDecisionBatchMaximumItems),
    leftOut: z.strictObject({
      alreadyDecided: z.int().min(0),
      notReviewable: z.int().min(0),
      suppressed: z.int().min(0),
    }),
    packId: z.guid(),
    proposalId: z.guid(),
    reasonCodes: z.array(candidateDecisionBatchReasonCodeSchema).min(1).max(3),
    roleId: z.guid(),
    roleTitle: z.string(),
    runNumber: z.int().min(1),
    /**
     * True when a band held more undecided people than the selection read, so
     * people past that read were never considered and may match it.
     */
    truncated: z.boolean(),
  }),
  /**
   * A new client Company the agent proposes: the name, the domain the research
   * will use and whether the client's agreement lets Provena train on its
   * hiring decisions. Nothing is created and no research starts until the
   * Member confirms the card.
   */
  company_create_proposal: z.strictObject({
    expiresAt: z.iso.datetime({ offset: true }),
    name: z.string().min(1).max(200),
    primaryDomain: z.string().min(4).max(253).nullable(),
    proposalId: z.guid(),
    trainingUse: z.enum(["allowed", "denied"]),
  }),
  /**
   * The Role a transcript is wanted for, so the chat can show a card where the
   * Member pastes or uploads it. The result holds no transcript and nothing is
   * written when it is made: the Member's submit on the card records the
   * transcript and starts the extraction. `mode` says whether that extracts a
   * first Role Brain or proposes changes to the current one.
   */
  role_transcript_request: z.strictObject({
    company,
    mode: z.enum(["extract", "refine"]),
    roleBrainState: z.enum([
      "absent",
      "not_approved",
      "approved",
      "changed_since_approval",
    ]),
    roleId: z.guid(),
    title: z.string(),
  }),
  member_identity: z.strictObject({
    displayName: z.string().nullable(),
    focus: z.strictObject({
      companyId: z.guid().nullable(),
      roleId: z.guid().nullable(),
    }),
    memberId: z.guid(),
  }),
  role_brief: z.strictObject({
    company,
    companyBrain: z.strictObject(briefBrainBase),
    jobDescription: z
      .strictObject({
        characterCount: z.int().min(0),
        sourceKind: z.enum(["pasted_text", "uploaded_file", "url"]),
        text: z.string().max(briefJobDescriptionTextMaximum).nullable(),
        truncated: z.boolean(),
      })
      .nullable(),
    /**
     * The one source whose text the model asked for, or null for a summary of
     * all three. A source that was not asked for carries its count and no text.
     */
    part: z.enum(["role_brain", "company_brain", "job_description"]).nullable(),
    roleBrain: z.strictObject({
      ...briefBrainBase,
      state: z.enum([
        "absent",
        "not_approved",
        "approved",
        "changed_since_approval",
      ]),
    }),
    roleId: z.guid(),
    status: z.enum(roleLifecycleStatuses),
    title: z.string(),
  }),
  /**
   * The open Roles of the focused Company, offered so the Member picks the one
   * a search belongs to. Open means draft, active or paused.
   */
  role_choice: z.strictObject({
    company,
    roles: z
      .array(
        z.strictObject({
          roleId: z.guid(),
          status: z.enum(roleLifecycleStatuses),
          title: z.string(),
        }),
      )
      .max(roleChoiceMaximum),
    total: z.int().min(0),
  }),
  /**
   * A draft Role the agent created from a job description. `focusMoved` is false
   * when the Member changed the conversation first, so `focus` is then what the
   * chat is still focused on.
   */
  /**
   * The newest version of the focused Role's search brief in this chat, as a
   * tool read or wrote it. `versionNumber` 0 means no version is stored yet and
   * `brief` is the empty one. Code, not the model, works out `readiness` and
   * `progress`.
   */
  sourcing_brief: z.strictObject({
    brief: sourcingBriefStoredSchema,
    briefId: z.guid().nullable(),
    /**
     * What this save changed in an answer that was already given. Left out when
     * nothing was, and in results stored before it existed.
     */
    change: sourcingBriefChangeSchema.optional(),
    progress: z.strictObject({
      aboutTotal: z.int().min(0),
      questionNumber: z.int().min(0),
    }),
    readiness: z.strictObject({
      /** What stops a search: the Role Brain gate or a waiting question. Absent in results stored before PRO-604. */
      blockers: z
        .array(z.enum(sourcingBriefReadinessBlockers))
        .max(sourcingBriefReadinessBlockers.length)
        .optional(),
      /** The in-play items still open, in the order asked. Absent in results stored before PRO-604. */
      openItems: z
        .array(z.enum(sourcingBriefItemKeys))
        .max(sourcingBriefItemKeys.length)
        .optional(),
      /** The required items still open, as results stored before PRO-604 name them; new results omit it. */
      openRequiredItems: z
        .array(z.enum(sourcingBriefItemKeys))
        .max(sourcingBriefItemKeys.length)
        .optional(),
      ready: z.boolean(),
    }),
    roleId: z.guid(),
    source: z.enum(["agent", "member"]).nullable(),
    versionNumber: z.int().min(0),
  }),
  /**
   * The companies a web search found for the agent's query, as the search
   * provider names them. `droppedCount` is what the tool left out because a row
   * had no usable id or name. Only these ids can go into a search brief.
   */
  company_lookup_results: z.strictObject({
    companies: z
      .array(agentCompanyLookupCompanySchema)
      .max(agentCompanyLookupMaximumResults),
    droppedCount: z.int().min(0).max(agentCompanyLookupMaximumResults),
    query: z.string().min(1).max(200),
  }),
  /**
   * What the brief asks the Member, which the chat draws as a card: one
   * question about one item, or a card of up to three questions with a
   * recommended answer each.
   */
  sourcing_question: z.union([
    sourcingQuestionItemResultSchema,
    sourcingQuestionCardResultSchema,
  ]),
  /**
   * How many of a run's judged Hidden people each requirement hid, by the
   * judge's verdict. Counts only: no person, no explanation, and no label for a
   * requirement that tests a protected attribute.
   */
  sourcing_run_verdicts: z.strictObject({
    countedPeople: z.int().min(0),
    countsAreSample: z.boolean(),
    hiddenCount: z.int().min(0),
    packId: z.guid(),
    protectedRequirementCount: z.int().min(0).max(packRequirementMaximum),
    requirements: z
      .array(
        z.strictObject({
          id: z.string().min(1).max(64),
          label: z.string().max(200),
          met: z.int().min(0),
          notEnoughEvidence: z.int().min(0),
          notMet: z.int().min(0),
          partly: z.int().min(0),
        }),
      )
      .max(packRequirementMaximum),
    roleId: z.guid(),
    runNumber: z.int().min(1),
  }),
  role_draft: z.strictObject({
    company,
    focus: z.strictObject({
      companyId: z.guid().nullable(),
      roleId: z.guid().nullable(),
    }),
    focusMoved: z.boolean(),
    jobDescription: z.strictObject({
      sourceKind: z.enum(["pasted_text", "url"]),
      versionId: z.guid().nullable(),
    }),
    roleId: z.guid(),
    status: z.literal("draft"),
    title: z.string(),
  }),
  role_detail: z.strictObject({
    company,
    roleId: z.guid(),
    setup: roleSetup,
    status: z.enum(roleLifecycleStatuses),
    title: z.string(),
  }),
  role_list: z.strictObject({
    company: company.nullable(),
    counts: roleCounts,
    roles: z.array(
      z.strictObject({
        assignee: z
          .strictObject({
            displayName: z.string().nullable(),
            memberId: z.guid(),
          })
          .nullable(),
        company,
        health: z
          .strictObject({
            approvalSignal: z.enum(["behind_target", "on_target"]),
            approvedThisWeek: z.int().min(0),
            pendingCount: z.int().min(0),
            pendingSignal: z.enum(["current", "none", "overdue"]),
            weeklyTarget: z.int().min(0),
          })
          .nullable(),
        roleId: z.guid(),
        status: z.enum(roleLifecycleStatuses),
        title: z.string(),
      }),
    ),
    status: z.enum(roleDashboardFilters),
  }),
  sourcing_pack: z
    .strictObject({
      createdAt: isoInstant,
      matchCandidates: z.array(packCandidate).max(packBandCandidateMaximum),
      matches: z.int().min(0),
      nearMissCandidates: z.array(packCandidate).max(packBandCandidateMaximum),
      nearMisses: z.int().min(0),
      packId: z.guid(),
      requirements: z.array(packRequirement).max(packRequirementMaximum),
      roleId: z.guid(),
      runNumber: z.int().min(1),
      status: z.enum(packRunStatuses),
      threadId: z.guid(),
      threadNumber: z.int().min(1),
    })
    .refine(
      (pack) =>
        [...pack.matchCandidates, ...pack.nearMissCandidates].every(
          (candidate) => candidate.verdicts.length === pack.requirements.length,
        ),
      { message: "A candidate needs one verdict per requirement." },
    ),
  sourcing_pack_list: z.strictObject({
    packs: z
      .array(
        z.strictObject({
          createdAt: isoInstant,
          matches: z.int().min(0),
          nearMisses: z.int().min(0),
          packId: z.guid(),
          readable: z.boolean(),
          runNumber: z.int().min(1),
          source: z.enum(["crust_search", "exa_search"]),
          status: z.enum(packRunStatuses),
          threadId: z.guid(),
          threadNumber: z.int().min(1),
        }),
      )
      .max(20),
    roleId: z.guid(),
    total: z.int().min(0),
  }),
}) satisfies { readonly [K in ToolResultKind]: z.ZodType };

export type ToolResultData<K extends ToolResultKind> = z.output<
  (typeof toolResultDataSchemas)[K]
>;

const conflictRefSchema = z.strictObject({
  currentLockVersion: z.string().nullable(),
  expectedLockVersion: z.string(),
  resourceId: z.string(),
  resourceType: z.string(),
});

function toolResultEnvelopeSchema<O extends z.ZodType>(data: O) {
  return z.discriminatedUnion("status", [
    z.strictObject({
      data,
      replayed: z.boolean(),
      status: z.literal("ok"),
    }),
    z.strictObject({
      data,
      proposalId: z.string(),
      status: z.literal("proposed"),
    }),
    z.strictObject({
      reason: z.enum(["lock_conflict", "stale_version"]),
      resource: conflictRefSchema,
      status: z.literal("conflict"),
    }),
    z.strictObject({
      code: z.enum(toolRefusalCodes),
      reason: z.string(),
      status: z.literal("refused"),
    }),
    z.strictObject({
      reason: z.string(),
      retryable: z.boolean(),
      status: z.literal("unavailable"),
    }),
  ]);
}

/**
 * The whole `ToolResult` for each kind, for a reader of stored or streamed
 * results. An unknown status or refusal code, a missing field or an extra key
 * fails, so the reader can say the result is unsupported instead of trusting it.
 */
export const toolResultSchemas = Object.freeze({
  conversation_focus: toolResultEnvelopeSchema(
    toolResultDataSchemas.conversation_focus,
  ),
  conversation_title: toolResultEnvelopeSchema(
    toolResultDataSchemas.conversation_title,
  ),
  candidate_profile: toolResultEnvelopeSchema(
    toolResultDataSchemas.candidate_profile,
  ),
  company_brain: toolResultEnvelopeSchema(toolResultDataSchemas.company_brain),
  company_detail: toolResultEnvelopeSchema(
    toolResultDataSchemas.company_detail,
  ),
  company_list: toolResultEnvelopeSchema(toolResultDataSchemas.company_list),
  member_identity: toolResultEnvelopeSchema(
    toolResultDataSchemas.member_identity,
  ),
  role_brief: toolResultEnvelopeSchema(toolResultDataSchemas.role_brief),
  role_choice: toolResultEnvelopeSchema(toolResultDataSchemas.role_choice),
  role_detail: toolResultEnvelopeSchema(toolResultDataSchemas.role_detail),
  role_draft: toolResultEnvelopeSchema(toolResultDataSchemas.role_draft),
  role_list: toolResultEnvelopeSchema(toolResultDataSchemas.role_list),
  sourcing_run_proposal: toolResultEnvelopeSchema(
    toolResultDataSchemas.sourcing_run_proposal,
  ),
  sourcing_search_proposal: toolResultEnvelopeSchema(
    toolResultDataSchemas.sourcing_search_proposal,
  ),
  sourcing_find_more_proposal: toolResultEnvelopeSchema(
    toolResultDataSchemas.sourcing_find_more_proposal,
  ),
  sourcing_feedback: toolResultEnvelopeSchema(
    toolResultDataSchemas.sourcing_feedback,
  ),
  candidate_decision_proposal: toolResultEnvelopeSchema(
    toolResultDataSchemas.candidate_decision_proposal,
  ),
  role_activation_proposal: toolResultEnvelopeSchema(
    toolResultDataSchemas.role_activation_proposal,
  ),
  role_archive_proposal: toolResultEnvelopeSchema(
    toolResultDataSchemas.role_archive_proposal,
  ),
  company_create_proposal: toolResultEnvelopeSchema(
    toolResultDataSchemas.company_create_proposal,
  ),
  role_transcript_request: toolResultEnvelopeSchema(
    toolResultDataSchemas.role_transcript_request,
  ),
  sourcing_pack: toolResultEnvelopeSchema(toolResultDataSchemas.sourcing_pack),
  sourcing_pack_list: toolResultEnvelopeSchema(
    toolResultDataSchemas.sourcing_pack_list,
  ),
  sourcing_brief: toolResultEnvelopeSchema(
    toolResultDataSchemas.sourcing_brief,
  ),
  sourcing_question: toolResultEnvelopeSchema(
    toolResultDataSchemas.sourcing_question,
  ),
  sourcing_run_verdicts: toolResultEnvelopeSchema(
    toolResultDataSchemas.sourcing_run_verdicts,
  ),
  company_lookup_results: toolResultEnvelopeSchema(
    toolResultDataSchemas.company_lookup_results,
  ),
}) satisfies {
  readonly [K in ToolResultKind]: z.ZodType<ToolResult<ToolResultData<K>>>;
};
