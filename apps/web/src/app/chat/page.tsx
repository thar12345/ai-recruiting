import { agentConversationLimits } from "@provena/application";
import { getTranslations } from "next-intl/server";

import { DocumentTitle } from "@/components/document-title";
import { loadChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import { requireChatPilot } from "@/features/chat/chat-pilot.server";
import { nextFocus, withFocus } from "@/features/chat/chat-shell-view-model";
import { loadChatWaitingData } from "@/features/chat/chat-waiting-data";
import { toWaitingView } from "@/features/chat/chat-waiting-view-model";
import { ChatHome } from "@/features/chat/components/chat-home";
import { parseScopedId } from "@/features/roles/scoped-id";
import { requireMember } from "@/lib/auth/require-member";

const noFocus = { companyId: null, roleId: null };

/**
 * `?role=` starts the chat on a Role, such as the one a Sourcing tab linked
 * from. It counts only when the Role is among the focus options, and nothing is
 * stored until the first message names the focus. The Company lists hold only
 * the first Companies, so the Role's own Company is added when the list lacks
 * it and the picker never shows an id.
 */
export default async function ChatHomePage(props: PageProps<"/chat">) {
  await requireMember();
  await requireChatPilot();
  const t = await getTranslations("Product.Chat.shell");
  const [options, waiting, searchParams] = await Promise.all([
    loadChatFocusOptions(),
    loadChatWaitingData(),
    props.searchParams,
  ]);
  const role = parseScopedId(searchParams.role);
  const initialFocus =
    options.status === "ready" && role.kind === "valid"
      ? nextFocus(options.options, noFocus, { roleId: role.value })
      : noFocus;
  const chosen =
    options.status === "ready"
      ? options.options.roles.find(
          (candidate) => candidate.roleId === initialFocus.roleId,
        )
      : undefined;
  const pickerOptions =
    options.status !== "ready"
      ? null
      : chosen === undefined
        ? options.options
        : withFocus(
            options.options,
            {
              companyId: chosen.companyId,
              companyName: chosen.companyName,
              roleId: chosen.roleId,
              roleName: chosen.title,
            },
            { company: chosen.companyName, role: chosen.title },
          );

  return (
    <>
      <DocumentTitle>{t("documentTitle")}</DocumentTitle>
      <ChatHome
        initialFocus={initialFocus}
        key={initialFocus.roleId ?? "no-role"}
        messageMaximumCharacters={
          agentConversationLimits.memberMessageMaximumCharacters
        }
        options={pickerOptions}
        waiting={toWaitingView(waiting)}
      />
    </>
  );
}
