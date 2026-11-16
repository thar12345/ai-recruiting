"use server";

import "server-only";

import { searchActiveRoleCompanies } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";
import { z } from "zod";

import { assertChatPilot } from "@/features/chat/chat-pilot.server";
import { chatFocusCompanyQueryMaximumLength } from "@/features/chat/chat-shell-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";

import type { ChatFocusCompany } from "./chat-focus-options-data";

const maximumCompanyResults = 50;
const companyQuerySchema = z
  .string()
  .trim()
  .max(chatFocusCompanyQueryMaximumLength);

export type ChatFocusCompanySearch =
  | Readonly<{ companies: readonly ChatFocusCompany[]; status: "loaded" }>
  | Readonly<{ status: "unavailable" }>;

/**
 * Search the active Companies a chat can be focused on by name, through the
 * same protected read the Role intake uses. Anything that is not a valid query,
 * or that the read could not answer, is "unavailable" rather than an empty list.
 */
export async function searchChatFocusCompaniesAction(
  query: string,
): Promise<ChatFocusCompanySearch> {
  const actor = await requireActiveMember();
  await assertChatPilot(actor);
  const parsed = companyQuerySchema.safeParse(query);
  if (!parsed.success) return Object.freeze({ status: "unavailable" });

  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof searchActiveRoleCompanies>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await searchActiveRoleCompanies(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      limit: maximumCompanyResults,
      query: parsed.data,
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    return Object.freeze({ status: "unavailable" });
  }
  return Object.freeze({
    companies: Object.freeze(
      result.companies.map((company) =>
        Object.freeze({ companyId: company.companyId, name: company.name }),
      ),
    ),
    status: "loaded",
  });
}
