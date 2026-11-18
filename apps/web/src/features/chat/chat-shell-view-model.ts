import type { ChatRecentItem } from "@/features/chat/chat-shell-data";
import type {
  ChatFocusOptions,
  ChatFocusRole,
} from "@/features/chat/chat-focus-options-data";

/** The longest Company search the picker sends; the server refuses more. */
export const chatFocusCompanyQueryMaximumLength = 200;

export const chatDetailsQueryKey = "manage";

export type ChatDetailsSection = "rename" | "archive";

/** What the sidebar draws for one chat. */
export type SidebarChat = Readonly<{
  href: `/chat/${string}`;
  id: string;
  /** An answer is on its way. */
  running: boolean;
  /** Null when the chat has no title yet, which the sidebar names in words. */
  title: string | null;
  unread: boolean;
}>;

export function toSidebarChat(item: ChatRecentItem): SidebarChat {
  return {
    href: `/chat/${encodeURIComponent(item.id)}`,
    id: item.id,
    running: item.hasRunningTurn,
    title: item.title,
    unread: item.unread,
  };
}

/** The chat a path opens, or null for any other page. */
export function chatIdFromPathname(pathname: string): string | null {
  const match = /^\/chat\/([^/]+)$/u.exec(pathname);
  if (match?.[1] === undefined) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/** What the server last said about each chat's unread mark. */
export function unreadSignature(
  recent: readonly ChatRecentItem[] | null,
): string {
  return (recent ?? [])
    .map((item) => `${item.id}:${String(item.unread)}`)
    .join("|");
}

/** The chats with the ones the Member has opened no longer marked unread. */
export function withViewed(
  chats: readonly SidebarChat[],
  viewedIds: readonly string[],
): readonly SidebarChat[] {
  return chats.map((chat) =>
    chat.unread && viewedIds.includes(chat.id)
      ? { ...chat, unread: false }
      : chat,
  );
}

/** The Roles a Company's picker offers; no Company means every Role. */
export function rolesForCompany(
  options: ChatFocusOptions,
  companyId: string | null,
): readonly ChatFocusRole[] {
  return companyId === null
    ? options.roles
    : options.roles.filter((role) => role.companyId === companyId);
}

/**
 * The picked Company and Role after a change. A Company that does not own the
 * picked Role clears the Role, and picking a Role names its Company.
 */
export function nextFocus(
  options: ChatFocusOptions,
  current: Readonly<{ companyId: string | null; roleId: string | null }>,
  change:
    | Readonly<{ companyId: string | null }>
    | Readonly<{ roleId: string | null }>,
): Readonly<{ companyId: string | null; roleId: string | null }> {
  if ("companyId" in change) {
    const roleStays =
      current.roleId !== null &&
      change.companyId !== null &&
      options.roles.some(
        (role) =>
          role.roleId === current.roleId && role.companyId === change.companyId,
      );
    return {
      companyId: change.companyId,
      roleId: roleStays ? current.roleId : null,
    };
  }
  if (change.roleId === null)
    return { companyId: current.companyId, roleId: null };
  const role = options.roles.find(
    (candidate) => candidate.roleId === change.roleId,
  );
  return role === undefined
    ? current
    : { companyId: role.companyId, roleId: role.roleId };
}

/**
 * The options with the chat's own Company and Role added when the lists did not
 * hold them, so a picker never opens on a blank. The lists carry only the first
 * Companies and the Roles that are not archived; the names come from the chat's
 * own reads, and a name that could not be read is shown by `fallback`.
 */
export function withFocus(
  options: ChatFocusOptions,
  focus: Readonly<{
    companyId: string | null;
    companyName: string | null;
    roleId: string | null;
    roleName: string | null;
  }>,
  fallback: Readonly<{ company: string; role: string }>,
): ChatFocusOptions {
  if (focus.companyId === null) return options;
  const companyName = focus.companyName ?? fallback.company;
  const companies = options.companies.some(
    (company) => company.companyId === focus.companyId,
  )
    ? options.companies
    : [...options.companies, { companyId: focus.companyId, name: companyName }];
  const roles =
    focus.roleId === null ||
    options.roles.some((role) => role.roleId === focus.roleId)
      ? options.roles
      : [
          ...options.roles,
          {
            companyId: focus.companyId,
            companyName,
            roleId: focus.roleId,
            status: "active" as const,
            title: focus.roleName ?? fallback.role,
          },
        ];
  return companies === options.companies && roles === options.roles
    ? options
    : { companies, roles };
}
