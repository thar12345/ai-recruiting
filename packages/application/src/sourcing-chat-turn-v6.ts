/**
 * What `runSourcingChatTurn` decides about a search-provider (envelope v6)
 * answer, kept pure so the adapter's one repair round and the turn's final
 * validation read the same rules. The model's envelope arrives only partly read
 * (`sourcingChatTurnOutputLenientSchemaV6`): its fixed keys are checked, and
 * its questions and proposal are judged here, where what the turn grounded and
 * what the thread already holds are known.
 *
 * Words the Member reads for a locked thread come from the web's copy catalog;
 * this module only picks the component.
 */

import {
  sourcingChatComponentsSchema,
  sourcingChatOptionQuestionsSchema,
  type SourcingChatComponent,
  type SourcingChatModelComponent,
  type SourcingChatOptionQuestion,
  type SourcingChatTurnKind,
  type SourcingChatTurnOutputLenientV6,
  type SourcingChecklistSpecV2,
} from "@provena/contracts";

import { checkSourcingProposalForSave } from "./sourcing-proposal-check.ts";
import {
  maximumFailureDetailCompanyIds,
  zodIssuesToFailureIssues,
  zodIssuesToRepairIssues,
} from "./sourcing-spec-check.ts";
import {
  knownSourcingSpecV2CompanyIds,
  knownSourcingSpecV2CompanyNames,
} from "./sourcing-chat-tools.ts";
import type {
  SourcingChatRepairIssue,
  SourcingChatTurnFailureDetail,
} from "./sourcing-chat-turn.ts";

/**
 * Stored as the turn's `agent_reply` on a locked thread, which the column
 * requires non-blank. It is audit text: the locked notice component is what
 * the Member sees, in the web's own words.
 */
export const lockedSourcingChatTurnReply =
  "This conversation was made with the previous search and is read-only.";

export const lockedSourcingChatTurnComponents = Object.freeze([
  Object.freeze({
    kind: "locked_notice" as const,
    reason: "crust_era" as const,
  }),
]);

export type AcceptedSourcingChatEnvelopeV6 = Readonly<{
  assumptions: readonly string[];
  /** The model's components, then the one built from its questions or its
   * proposal; never a component the model may not write. */
  components: readonly SourcingChatComponent[];
  intent: SourcingChatTurnKind;
  /** Non-null exactly on a proposal: the text and the re-grounded spec. */
  proposal: Readonly<{
    groundedSpec: SourcingChecklistSpecV2;
    promptText: string;
  }> | null;
  questions: readonly SourcingChatOptionQuestion[] | null;
  reply: string;
}>;

export type SourcingChatEnvelopeV6Check =
  | Readonly<{ accepted: AcceptedSourcingChatEnvelopeV6; ok: true }>
  | Readonly<{
      detail: SourcingChatTurnFailureDetail;
      ok: false;
      repairIssues: readonly SourcingChatRepairIssue[];
    }>;

function refusal(
  detail: SourcingChatTurnFailureDetail,
  repairIssues: readonly SourcingChatRepairIssue[],
): SourcingChatEnvelopeV6Check {
  return Object.freeze({
    detail: Object.freeze(detail),
    ok: false,
    repairIssues: Object.freeze(repairIssues),
  });
}

function kindMismatch(
  path: "proposal" | "questions",
  message: string,
): SourcingChatEnvelopeV6Check {
  return refusal({ reason: "envelope_kind_mismatch" }, [
    { code: "envelope_kind_mismatch", message, path },
  ]);
}

const nothingElse = (value: unknown): boolean =>
  value === null || value === undefined;

/** The kind says what the turn is; the other two payloads must be absent. A
 * turn that answers a question bundle may not ask a fresh one: the stored turn
 * is either an answer to a bundle or the one presenting it. */
function checkKindPayloads(
  envelope: SourcingChatTurnOutputLenientV6,
  answeringQuestions: boolean,
): SourcingChatEnvelopeV6Check | null {
  const hasQuestions = !nothingElse(envelope.questions);
  const hasProposal = !nothingElse(envelope.proposal);
  switch (envelope.kind) {
    case "answer":
    case "acknowledge":
      if (hasQuestions) {
        return kindMismatch(
          "questions",
          `A "${envelope.kind}" turn must have null "questions".`,
        );
      }
      if (hasProposal) {
        return kindMismatch(
          "proposal",
          `A "${envelope.kind}" turn must have a null "proposal".`,
        );
      }
      return null;
    case "clarify":
      if (answeringQuestions) {
        return kindMismatch(
          "questions",
          "The Member has just answered a question bundle; do not ask again. Propose with the assumptions you state, or answer.",
        );
      }
      if (!hasQuestions) {
        return kindMismatch(
          "questions",
          'A "clarify" turn requires "questions".',
        );
      }
      if (hasProposal) {
        return kindMismatch(
          "proposal",
          'A "clarify" turn must have a null "proposal".',
        );
      }
      return null;
    case "proposal":
      if (!hasProposal) {
        return kindMismatch(
          "proposal",
          'A "proposal" turn requires a "proposal".',
        );
      }
      if (hasQuestions) {
        return kindMismatch(
          "questions",
          'A "proposal" turn must have null "questions".',
        );
      }
      return null;
  }
}

/**
 * Company lists name companies the Member will read as fact, so each id must
 * come from this turn's lookups (or the persona the turn stands on), and a
 * grounded company is shown under its own name: the lookup's, or the one the
 * persona it was carried over from gives it.
 */
function groundedModelComponents(
  components: readonly SourcingChatModelComponent[],
  known: ReadonlySet<string>,
  grounded: ReadonlyMap<string, string>,
):
  | Readonly<{ components: readonly SourcingChatModelComponent[]; ok: true }>
  | Readonly<{ companyIds: readonly string[]; ok: false }> {
  const ungrounded: string[] = [];
  const result = components.map((component) => {
    if (component.kind !== "company_list") return component;
    for (const company of component.companies) {
      if (
        !known.has(company.providerCompanyId) &&
        !grounded.has(company.providerCompanyId) &&
        !ungrounded.includes(company.providerCompanyId)
      ) {
        ungrounded.push(company.providerCompanyId);
      }
    }
    return {
      ...component,
      companies: component.companies.map((company) => ({
        ...company,
        name: grounded.get(company.providerCompanyId) ?? company.name,
      })),
    };
  });
  return ungrounded.length > 0
    ? Object.freeze({
        companyIds: Object.freeze(
          ungrounded.slice(0, maximumFailureDetailCompanyIds),
        ),
        ok: false as const,
      })
    : Object.freeze({ components: Object.freeze(result), ok: true as const });
}

/**
 * Every check a v6 envelope must pass, in the order the turn applies them: the
 * kind's own payload rules, the question bundle's schema, the company lists'
 * grounding, the proposal (see `checkSourcingProposalForSave`), and the stored
 * components' own schema. Pure.
 */
export function checkSourcingChatEnvelopeV6(
  envelope: SourcingChatTurnOutputLenientV6,
  context: Readonly<{
    /** True when the message being answered is the Member's answers to an
     * earlier bundle. */
    answeringQuestions: boolean;
    baseSpec: SourcingChecklistSpecV2 | null;
    grounded: ReadonlyMap<string, string>;
    /** The cap of the run a proposal would start; see `checkSourcingProposalForSave`. */
    maximumCostMicroUsd: number;
  }>,
): SourcingChatEnvelopeV6Check {
  const mismatch = checkKindPayloads(envelope, context.answeringQuestions);
  if (mismatch !== null) return mismatch;

  const known = knownSourcingSpecV2CompanyIds(context.baseSpec);
  const listed = groundedModelComponents(
    envelope.components,
    known,
    new Map([
      ...knownSourcingSpecV2CompanyNames(context.baseSpec),
      ...context.grounded,
    ]),
  );
  if (!listed.ok) {
    return refusal(
      {
        companyIds: listed.companyIds,
        reason: "component_company_ungrounded",
      },
      [
        {
          code: "company_ungrounded",
          message: `Company ids ${listed.companyIds.join(", ")} in a company list were not returned by a company_lookup in this turn. Remove them, or look them up first.`,
          path: "components",
        },
      ],
    );
  }

  let questions: readonly SourcingChatOptionQuestion[] | null = null;
  let proposal: AcceptedSourcingChatEnvelopeV6["proposal"] = null;
  const components: SourcingChatComponent[] = [...listed.components];

  if (envelope.kind === "clarify") {
    const parsed = sourcingChatOptionQuestionsSchema.safeParse(
      envelope.questions,
    );
    if (!parsed.success) {
      return refusal(
        {
          issues: zodIssuesToFailureIssues(parsed.error.issues),
          reason: "questions_invalid",
        },
        zodIssuesToRepairIssues(parsed.error.issues).map((issue) => ({
          ...issue,
          path:
            issue.path === "(root)" ? "questions" : `questions.${issue.path}`,
        })),
      );
    }
    questions = parsed.data;
    components.push({ kind: "question_options", questions: parsed.data });
  }

  if (envelope.kind === "proposal") {
    const checked = checkSourcingProposalForSave(envelope.proposal, {
      baseSpec: context.baseSpec,
      grounded: context.grounded,
      maximumCostMicroUsd: context.maximumCostMicroUsd,
    });
    if (!checked.ok) return refusal(checked.detail, checked.repairIssues);
    proposal = Object.freeze({
      groundedSpec: checked.groundedProposal.spec,
      promptText: checked.groundedProposal.promptText,
    });
    components.push({
      additions: checked.groundedProposal.additions,
      assumptions: envelope.assumptions,
      kind: "proposal",
      promptText: checked.groundedProposal.promptText,
    });
  }

  const storable = sourcingChatComponentsSchema.safeParse(components);
  if (!storable.success) {
    return refusal(
      {
        issues: zodIssuesToFailureIssues(storable.error.issues),
        reason: "envelope_schema_invalid",
      },
      zodIssuesToRepairIssues(storable.error.issues),
    );
  }

  return Object.freeze({
    accepted: Object.freeze({
      assumptions: envelope.assumptions,
      components: Object.freeze(storable.data),
      intent: envelope.kind,
      proposal,
      questions,
      reply: envelope.reply,
    }),
    ok: true,
  });
}
