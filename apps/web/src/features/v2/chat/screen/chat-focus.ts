import type { Route } from "next";

import type { V2ChatTarget } from "@/features/v2/chat/parts/shared-schemas";
import {
  sampleCompanies,
  sampleRoles,
  type SampleCompanyId,
  type SampleRole,
  type SampleRoleId,
} from "@/features/v2/sample-data/shared";
import { v2Href, v2Routes } from "@/features/v2/shell/routes";

/** The company and role the pickers show. A company with no roles has no role. */
export type ChatFocus = Readonly<{
  companyId: SampleCompanyId;
  roleId: SampleRoleId | null;
}>;

/** What a scripted turn switches the pickers to when its answer lands. */
export type ChatTurnFocus = Readonly<{
  company?: SampleCompanyId | undefined;
  role?: SampleRoleId | undefined;
}>;

export type ChatSearchParams = Readonly<
  Record<string, string | readonly string[] | undefined>
>;

export const defaultChatFocus: ChatFocus = {
  companyId: "string",
  roleId: "fe",
};

function single(
  value: string | readonly string[] | undefined,
): string | undefined {
  return typeof value === "string" ? value : value?.[0];
}

export function rolesOfCompany(
  companyId: SampleCompanyId,
): readonly SampleRole[] {
  return sampleRoles.filter((role) => role.companyId === companyId);
}

export function firstRoleOf(companyId: SampleCompanyId): SampleRoleId | null {
  return rolesOfCompany(companyId)[0]?.id ?? null;
}

/**
 * Reads `?company=&role=`. No company opens String's Founding Engineer, a role
 * alone opens its company, and a role of another company falls back to the
 * chosen company's first role.
 */
export function parseChatFocus(params: ChatSearchParams): ChatFocus {
  const company = sampleCompanies.find(
    ({ id }) => id === single(params.company),
  );
  const role = sampleRoles.find(({ id }) => id === single(params.role));

  if (company === undefined) {
    return role === undefined
      ? defaultChatFocus
      : { companyId: role.companyId, roleId: role.id };
  }

  return {
    companyId: company.id,
    roleId: role?.companyId === company.id ? role.id : firstRoleOf(company.id),
  };
}

/** The focus after a company is picked: that company's first role. */
export function focusOnCompany(companyId: SampleCompanyId): ChatFocus {
  return { companyId, roleId: firstRoleOf(companyId) };
}

/** The focus after a scripted turn lands. A turn with no focus changes nothing. */
export function applyTurnFocus(
  focus: ChatFocus,
  turnFocus: ChatTurnFocus | undefined,
): ChatFocus {
  if (turnFocus === undefined) return focus;

  const roleCompany = sampleRoles.find(
    ({ id }) => id === turnFocus.role,
  )?.companyId;
  const companyId = turnFocus.company ?? roleCompany ?? focus.companyId;

  if (turnFocus.role !== undefined) {
    return { companyId, roleId: turnFocus.role };
  }

  return companyId === focus.companyId ? focus : focusOnCompany(companyId);
}

/** Whether a turn's focus names the current company and role. */
export function turnFocusMatches(
  turnFocus: ChatTurnFocus | undefined,
  focus: ChatFocus | undefined,
): boolean {
  if (turnFocus === undefined || focus === undefined) return false;
  if (turnFocus.company === undefined && turnFocus.role === undefined) {
    return false;
  }

  return (
    (turnFocus.company === undefined ||
      turnFocus.company === focus.companyId) &&
    (turnFocus.role === undefined || turnFocus.role === focus.roleId)
  );
}

/**
 * The link for a target in a message. A missing company comes from the focus
 * the message was answered under, and a missing role only when the target is
 * on that company, so a Harbor link never carries String's role. Clients is
 * the exception: a role there opens that role's detail instead of the company
 * and its role list, so only a role the target names is carried.
 */
export function chatTargetHref(
  target: V2ChatTarget,
  snapshot: ChatFocus,
): Route {
  const company = target.company ?? snapshot.companyId;
  const inheritsRole =
    target.screen !== "clients" &&
    (target.company === undefined || target.company === snapshot.companyId);

  return v2Href(v2Routes[target.screen], {
    company,
    role:
      target.role ??
      (inheritsRole ? (snapshot.roleId ?? undefined) : undefined),
    view: target.view,
  });
}
