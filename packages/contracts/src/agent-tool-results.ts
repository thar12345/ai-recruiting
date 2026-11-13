/**
 * The closed set of result kinds an agent tool can declare. The chat renderer
 * matches a tool result to a component by this token, so adding a kind without
 * a component must fail to compile there.
 */
export const toolResultKinds = Object.freeze([
  "member_identity",
  "company_list",
  "company_detail",
  "role_list",
  "role_detail",
] as const);

export type ToolResultKind = (typeof toolResultKinds)[number];
