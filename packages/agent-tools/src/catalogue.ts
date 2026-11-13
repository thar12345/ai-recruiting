import type { AgentTool } from "./contract.ts";
import { companiesGet } from "./companies/companies-get.ts";
import { companiesSearch } from "./companies/companies-search.ts";
import { conversationRename } from "./conversations/conversation-rename.ts";
import { focusSet } from "./conversations/focus-set.ts";
import { whoami } from "./members/whoami.ts";
import { rolesGet } from "./roles/roles-get.ts";
import { rolesList } from "./roles/roles-list.ts";
import { sourcingRunSearch } from "./sourcing/sourcing-run-search.ts";

export const agentToolCatalogue: readonly AgentTool[] = Object.freeze([
  whoami,
  companiesSearch,
  companiesGet,
  rolesList,
  rolesGet,
  focusSet,
  conversationRename,
  sourcingRunSearch,
]);
