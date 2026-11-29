import {
  isClientContextSourceGroup,
  type ClientContextSourceGroup,
} from "./client-context-source.ts";
import type { ContextItemKind } from "./client-context-item.ts";

/**
 * What a context ask is about: the whole Company, or one Role of it. The
 * database checks the code prefix, so a change here needs a migration.
 */
export const contextAskScopes = Object.freeze(["company", "role"] as const);

export type ContextAskScope = (typeof contextAskScopes)[number];

export type ContextAsk = Readonly<{
  /** Stable for ever: stored on requests and results, so a code is never reused for another meaning. */
  code: string;
  scope: ContextAskScope;
  /**
   * What Provena needs, written as a description. The client's assistant reads
   * it as data, so no sentence tells it to use a tool or a connector.
   */
  text: string;
  /** The kinds of context item that answer the ask. */
  itemKinds: readonly ContextItemKind[];
  /** Where the answer is usually found, most likely first. */
  sourceGroups: readonly ClientContextSourceGroup[];
}>;

function ask(
  code: string,
  scope: ContextAskScope,
  text: string,
  itemKinds: readonly ContextItemKind[],
  sourceGroups: readonly ClientContextSourceGroup[],
): ContextAsk {
  return Object.freeze({
    code,
    scope,
    text,
    itemKinds: Object.freeze([...itemKinds]),
    sourceGroups: Object.freeze([...sourceGroups]),
  });
}

/**
 * The closed list of things Provena asks a client for. The database checks the
 * same codes in the same order (`private.context_ask_codes`), so a change here
 * needs a migration and the wording needs Product's approval.
 */
export const contextAskCatalogue: readonly ContextAsk[] = Object.freeze([
  ask(
    "company_overview_product",
    "company",
    "What the company does and the products it sells.",
    ["document", "note"],
    ["google_drive", "notion", "other_documents"],
  ),
  ask(
    "company_customers_market",
    "company",
    "Who the company's customers are and the market it serves.",
    ["document", "note"],
    ["google_drive", "notion", "other_documents"],
  ),
  ask(
    "company_competitors",
    "company",
    "The companies it competes with and how it differs from them.",
    ["document", "note", "chat_thread"],
    ["google_drive", "notion", "slack", "other_documents"],
  ),
  ask(
    "company_technology",
    "company",
    "The technology the company builds with and its engineering setup.",
    ["document", "note"],
    ["notion", "google_drive", "other_documents"],
  ),
  ask(
    "company_stage_funding",
    "company",
    "The company's stage, funding history and investors.",
    ["document", "note"],
    ["google_drive", "notion", "other_documents"],
  ),
  ask(
    "company_momentum_plans",
    "company",
    "Recent milestones and the company's plans for the next year.",
    ["document", "note", "chat_thread"],
    ["google_drive", "notion", "slack", "other_documents"],
  ),
  ask(
    "company_team_structure",
    "company",
    "How the team is organised, with its size and reporting lines.",
    ["org_chart", "document"],
    ["google_drive", "notion", "other_documents"],
  ),
  ask(
    "company_past_hire_sources",
    "company",
    "Where the company's recent hires came from.",
    ["document", "note", "chat_thread"],
    ["slack", "google_drive", "notion", "other_documents"],
  ),
  ask(
    "company_why_join",
    "company",
    "Why people choose to join the company.",
    ["document", "note", "chat_thread"],
    ["google_drive", "notion", "slack", "other_documents"],
  ),
  ask(
    "role_job_description",
    "role",
    "The job description for this role.",
    ["job_description", "document"],
    ["google_drive", "notion", "gmail", "other_documents"],
  ),
  ask(
    "role_intake_notes",
    "role",
    "Notes or a transcript from the intake or kickoff meeting for this role.",
    ["meeting_transcript", "note", "document"],
    ["meeting_notes", "google_drive", "notion", "other_documents"],
  ),
  ask(
    "role_hire_discussions",
    "role",
    "Discussions about this hire among the hiring team.",
    ["chat_thread", "email_thread"],
    ["slack", "gmail"],
  ),
  ask(
    "role_must_haves_dealbreakers",
    "role",
    "The must-haves and dealbreakers for this role.",
    ["document", "note", "chat_thread"],
    ["google_drive", "notion", "slack", "meeting_notes"],
  ),
  ask(
    "role_target_backgrounds",
    "role",
    "Companies and backgrounds the ideal candidate might come from.",
    ["document", "note", "chat_thread"],
    ["google_drive", "notion", "slack", "meeting_notes"],
  ),
  ask(
    "role_compensation_level",
    "role",
    "The compensation range and level for this role.",
    ["document", "note", "email_thread"],
    ["google_drive", "notion", "gmail", "other_documents"],
  ),
  ask(
    "role_location_setup",
    "role",
    "Where this role is based and its working arrangement.",
    ["document", "note", "chat_thread"],
    ["google_drive", "notion", "slack", "other_documents"],
  ),
  ask(
    "role_interview_process",
    "role",
    "The interview process and who takes part in it.",
    ["document", "note", "email_thread"],
    ["google_drive", "notion", "gmail", "other_documents"],
  ),
  ask(
    "role_why_attractive",
    "role",
    "What makes this role attractive to a strong candidate.",
    ["document", "note", "meeting_transcript", "chat_thread"],
    ["meeting_notes", "slack", "google_drive", "notion"],
  ),
]);

export const contextAskCodes: readonly string[] = Object.freeze(
  contextAskCatalogue.map((entry) => entry.code),
);

/** The codes of one scope, in catalogue order. A request holds exactly these asks. */
export function contextAskCodesFor(scope: ContextAskScope): readonly string[] {
  return Object.freeze(
    contextAskCatalogue
      .filter((entry) => entry.scope === scope)
      .map((entry) => entry.code),
  );
}

export function findContextAsk(code: string): ContextAsk | null {
  return contextAskCatalogue.find((entry) => entry.code === code) ?? null;
}

/**
 * The ask's usual source groups that the connection allows, in the ask's
 * order. It can be empty: the ask is still shown, with no hint, so a client
 * who allowed only other sources is never told to look in one they refused.
 */
export function contextAskSourceHints(
  entry: ContextAsk,
  allowedSourceGroups: readonly string[],
): readonly ClientContextSourceGroup[] {
  return entry.sourceGroups.filter(
    (group) =>
      isClientContextSourceGroup(group) && allowedSourceGroups.includes(group),
  );
}
