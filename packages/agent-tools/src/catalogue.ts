import type { AgentTool } from "./contract.ts";
import { companiesGet } from "./companies/companies-get.ts";
import { companiesSearch } from "./companies/companies-search.ts";
import { conversationRename } from "./conversations/conversation-rename.ts";
import { focusSet } from "./conversations/focus-set.ts";
import { candidateGetProfile } from "./candidates/candidate-get-profile.ts";
import { whoami } from "./members/whoami.ts";
import { rolesGet } from "./roles/roles-get.ts";
import { rolesGetBrief } from "./roles/roles-get-brief.ts";
import { rolesCreateDraft } from "./roles/roles-create-draft.ts";
import { rolesList } from "./roles/roles-list.ts";
import { rolesListOpen } from "./roles/roles-list-open.ts";
import { sourcingRunSearch } from "./sourcing/sourcing-run-search.ts";
import { sourcingGetPack } from "./sourcing/sourcing-get-pack.ts";
import { sourcingListPacks } from "./sourcing/sourcing-list-packs.ts";

export const agentToolCatalogue: readonly AgentTool[] = Object.freeze([
  whoami,
  companiesSearch,
  companiesGet,
  rolesList,
  rolesListOpen,
  rolesGet,
  rolesGetBrief,
  sourcingListPacks,
  sourcingGetPack,
  candidateGetProfile,
  focusSet,
  conversationRename,
  rolesCreateDraft,
  sourcingRunSearch,
]);
