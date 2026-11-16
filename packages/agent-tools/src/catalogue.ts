import type { AgentTool } from "./contract.ts";
import { companiesCreate } from "./companies/companies-create.ts";
import { companiesGet } from "./companies/companies-get.ts";
import { companiesGetBrain } from "./companies/companies-get-brain.ts";
import { companiesSearch } from "./companies/companies-search.ts";
import { companyLookup } from "./companies/company-lookup.ts";
import { conversationRename } from "./conversations/conversation-rename.ts";
import { focusSet } from "./conversations/focus-set.ts";
import { candidateGetProfile } from "./candidates/candidate-get-profile.ts";
import { whoami } from "./members/whoami.ts";
import { rolesGet } from "./roles/roles-get.ts";
import { rolesGetBrief } from "./roles/roles-get-brief.ts";
import { rolesCreateDraft } from "./roles/roles-create-draft.ts";
import { rolesList } from "./roles/roles-list.ts";
import { rolesProposeActivation } from "./roles/roles-propose-activation.ts";
import { rolesProposeArchive } from "./roles/roles-propose-archive.ts";
import { rolesRequestTranscript } from "./roles/roles-request-transcript.ts";
import { rolesListOpen } from "./roles/roles-list-open.ts";
import { sourcingAskQuestion } from "./sourcing/sourcing-ask-question.ts";
import { sourcingExplainRun } from "./sourcing/sourcing-explain-run.ts";
import { sourcingFindMore } from "./sourcing/sourcing-find-more.ts";
import { sourcingGetBrief } from "./sourcing/sourcing-get-brief.ts";
import { sourcingGetFeedback } from "./sourcing/sourcing-get-feedback.ts";
import { sourcingProposeDecisions } from "./sourcing/sourcing-propose-decisions.ts";
import { sourcingProposeSearch } from "./sourcing/sourcing-propose-search.ts";
import { sourcingUpdateBrief } from "./sourcing/sourcing-update-brief.ts";
import { sourcingGetPack } from "./sourcing/sourcing-get-pack.ts";
import { sourcingListPacks } from "./sourcing/sourcing-list-packs.ts";

export const agentToolCatalogue: readonly AgentTool[] = Object.freeze([
  whoami,
  companiesSearch,
  companiesGet,
  companiesGetBrain,
  companyLookup,
  rolesList,
  rolesListOpen,
  rolesGet,
  rolesGetBrief,
  sourcingListPacks,
  sourcingGetPack,
  sourcingExplainRun,
  sourcingGetBrief,
  candidateGetProfile,
  focusSet,
  conversationRename,
  rolesCreateDraft,
  rolesProposeActivation,
  rolesProposeArchive,
  sourcingUpdateBrief,
  sourcingAskQuestion,
  sourcingProposeSearch,
  sourcingGetFeedback,
  sourcingFindMore,
  sourcingProposeDecisions,
  companiesCreate,
  rolesRequestTranscript,
]);
