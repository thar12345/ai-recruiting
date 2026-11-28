import "server-only";
import { z } from "zod";

import { createDatabase, type Database } from "@provena/database";
import { loadWebServerConfig } from "@provena/config/web-server";
import { requireActiveMember } from "@/lib/auth/require-member";
import type { LinkedInSequenceData } from "./linkedin-sequence-view";

export async function loadLinkedInSequenceData(
  roleId: string,
): Promise<LinkedInSequenceData> {
  const actor = await requireActiveMember();
  if (!z.uuid().safeParse(roleId).success) return { status: "not_found" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadLinkedInSequence(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      { roleId },
    );
    if (result.outcome !== "loaded") return { status: "not_found" };
    const snapshot = result.snapshot;
    return {
      status: "ready",
      view: {
        currentVersionId: snapshot.currentVersionId,
        reviewedVersionId: snapshot.reviewedVersionId,
        lockVersion: snapshot.lockVersion?.toString() ?? null,
        reviewedVersion:
          snapshot.reviewedVersion === null
            ? null
            : {
                ...snapshot.reviewedVersion,
                createdAt: snapshot.reviewedVersion.createdAt.toISOString(),
              },
        versions: snapshot.versions.map((version) => ({
          ...version,
          createdAt: version.createdAt.toISOString(),
        })),
        hasMore: snapshot.hasMore,
        sender: snapshot.sender,
      },
    };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
