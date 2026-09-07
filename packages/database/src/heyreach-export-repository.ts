import {
  parseHeyReachExportArtifact,
  parseHeyReachExportDownloadDescriptor,
  parseHeyReachExportReceipt,
  parseHeyReachExportSnapshot,
  prepareHeyReachExportRequest,
  type CampaignPublicationActor,
  type HeyReachExportCommit,
  type HeyReachExportPorts,
  type HeyReachExportQuery,
  type HeyReachExportReadPort,
  type HeyReachExportHistoryQuery,
  type HeyReachExportHistoryRow,
} from "@provena/application";
import {
  normalizeSuppressionLinkedInUrl,
  parseHeyReachExportRequest,
} from "@provena/domain";
import type { CampaignPublicationQueryExecutor } from "./campaign-publication-repository.ts";
import {
  isPublicationSerializationFailure,
  publicationCount,
  publicationDate,
  publicationKeys,
  publicationNullable,
  publicationRows,
  publicationString,
  publicationUuid,
  retryPublicationSerialization,
} from "./publication-values.ts";

type ExportRepository = Pick<
  HeyReachExportPorts,
  "loadExportReplay" | "loadExportCandidates" | "commitExport"
> &
  HeyReachExportReadPort;
const refusals = [
  "idempotency_conflict",
  "role_not_found",
  "invalid_request",
  "actor_forbidden",
] as const;
function actor(value: unknown): CampaignPublicationActor {
  const row = publicationKeys(value, ["actorMemberId", "actorAuthUserId"]);
  return Object.freeze({
    actorMemberId: publicationUuid(row.actorMemberId),
    actorAuthUserId: publicationUuid(row.actorAuthUserId),
  });
}
function querySnapshot(input: unknown): HeyReachExportQuery {
  const row = publicationKeys(input, ["actor", "request", "requestHash"]);
  const request = parseHeyReachExportRequest(row.request);
  if (
    request === null ||
    typeof row.requestHash !== "string" ||
    !/^[0-9a-f]{64}$/u.test(row.requestHash)
  )
    throw new TypeError("Invalid export query.");
  return Object.freeze({
    actor: actor(row.actor),
    request,
    requestHash: row.requestHash,
  });
}
async function validHash(query: HeyReachExportQuery): Promise<boolean> {
  const prepared = await prepareHeyReachExportRequest(query.request);
  return prepared.ok && prepared.value.requestHash === query.requestHash;
}
function commandSnapshot(input: unknown): HeyReachExportCommit {
  const row = publicationKeys(input, [
    "actor",
    "request",
    "requestHash",
    "companyId",
    "correlationId",
    "artifact",
    "members",
  ]);
  const query = querySnapshot({
    actor: row.actor,
    request: row.request,
    requestHash: row.requestHash,
  });
  const companyId = publicationUuid(row.companyId);
  const correlationId = publicationUuid(row.correlationId);
  const artifact = parseHeyReachExportArtifact(
    row.artifact,
    companyId,
    query.request.roleId,
  );
  if (
    artifact === null ||
    !Array.isArray(row.members) ||
    row.members.length === 0
  )
    throw new TypeError("Invalid export command.");
  const seen = new Set<string>();
  const members = row.members.map((raw: unknown) => {
    const item = publicationKeys(raw, ["membershipId", "linkedinUrlSnapshot"]);
    const membershipId = publicationUuid(item.membershipId);
    const linkedin = normalizeSuppressionLinkedInUrl(item.linkedinUrlSnapshot);
    if (
      seen.has(membershipId) ||
      !linkedin.ok ||
      item.linkedinUrlSnapshot !==
        `https://www.${linkedin.value.normalizedValue}` ||
      (query.request.scope.kind === "member" &&
        query.request.scope.membershipId !== membershipId)
    )
      throw new TypeError("Invalid export member snapshot.");
    seen.add(membershipId);
    return Object.freeze({
      membershipId,
      linkedinUrlSnapshot: item.linkedinUrlSnapshot,
    });
  });
  return Object.freeze({
    ...query,
    companyId,
    correlationId,
    artifact,
    members: Object.freeze(members),
  });
}
function one(value: unknown, payload: string): Record<string, unknown> {
  const rows = publicationRows(value);
  if (rows.length !== 1) throw new TypeError("Invalid export result count.");
  return publicationKeys(rows[0], ["outcome", payload]);
}
function refusal(row: Record<string, unknown>, payload: string) {
  const outcome = refusals.find((code) => code === row.outcome);
  return outcome !== undefined && row[payload] === null ? outcome : null;
}
function historyRow(
  value: unknown,
  query: HeyReachExportHistoryQuery,
): HeyReachExportHistoryRow {
  const row = publicationKeys(value, [
    "exportId",
    "createdAt",
    "createdByName",
    "rowCount",
    "formatVersion",
    "fileArtifactId",
    "objectPath",
  ]);
  const fileArtifactId = publicationUuid(row.fileArtifactId);
  const path = publicationString(row.objectPath);
  const companyId = publicationUuid(path.split("/")[0]);
  const count = publicationCount(row.rowCount);
  if (
    row.formatVersion !== 1 ||
    count === 0 ||
    path !== `${companyId}/${query.roleId}/${fileArtifactId}/heyreach-v1.csv`
  )
    throw new TypeError("Invalid export history association.");
  return Object.freeze({
    exportId: publicationUuid(row.exportId),
    createdAt: publicationDate(row.createdAt),
    createdByName: publicationNullable(row.createdByName, publicationString),
    rowCount: count,
    formatVersion: 1,
    fileArtifactId,
    objectPath: path,
  });
}

/**
 * Prepared M6 function-only adapter: no production handle composes this yet.
 * SQL, grants and actual concurrency/Storage acceptance must land after M5.
 * SQL derives request hashes and repeats all eligibility/set/URL checks under
 * locks. Local validation cannot replace that protected serialization barrier.
 */
export function createHeyReachExportRepository(
  execute: CampaignPublicationQueryExecutor,
  createError: () => Error,
): ExportRepository {
  return {
    async loadExportReplay(input) {
      let query: HeyReachExportQuery;
      try {
        query = querySnapshot(input);
      } catch {
        return { outcome: "invalid_request" };
      }
      try {
        if (!(await validHash(query))) return { outcome: "invalid_request" };
        const row = one(
          await execute`select outcome, receipt_json as receipt from private.load_heyreach_export_replay(
          ${query.actor.actorMemberId}::uuid, ${query.actor.actorAuthUserId}::uuid, ${query.request.roleId}::uuid,
          ${JSON.stringify(query.request.scope)}::jsonb, ${query.request.idempotencyKey}::uuid)`,
          "receipt",
        );
        const refused = refusal(row, "receipt");
        if (refused !== null) return { outcome: refused };
        if (row.outcome === "not_created" && row.receipt === null)
          return { outcome: "not_created" };
        const receipt =
          row.outcome === "replayed"
            ? parseHeyReachExportReceipt(row.receipt, query)
            : null;
        if (receipt === null) throw createError();
        return { outcome: "replayed", receipt };
      } catch {
        throw createError();
      }
    },
    async loadExportCandidates(input) {
      let query: HeyReachExportQuery;
      try {
        query = querySnapshot(input);
      } catch {
        return { outcome: "invalid_request" };
      }
      try {
        if (!(await validHash(query))) return { outcome: "invalid_request" };
        const row = one(
          await execute`select outcome, snapshot_json as snapshot from private.load_heyreach_export_candidates(
          ${query.actor.actorMemberId}::uuid, ${query.actor.actorAuthUserId}::uuid, ${query.request.roleId}::uuid,
          ${JSON.stringify(query.request.scope)}::jsonb)`,
          "snapshot",
        );
        const refused = refusal(row, "snapshot");
        if (refused !== null && refused !== "idempotency_conflict")
          return { outcome: refused };
        const snapshot =
          row.outcome === "loaded"
            ? parseHeyReachExportSnapshot(row.snapshot, query)
            : null;
        if (snapshot === null) throw createError();
        return { outcome: "loaded", snapshot };
      } catch {
        throw createError();
      }
    },
    async commitExport(input) {
      let command: HeyReachExportCommit;
      try {
        command = commandSnapshot(input);
      } catch {
        return { outcome: "invalid_request" };
      }
      const scope = JSON.stringify(command.request.scope);
      const members = JSON.stringify(command.members);
      try {
        if (!(await validHash(command))) return { outcome: "invalid_request" };
        // Only explicit PostgreSQL aborts retry. A network/unknown result must
        // escape to application replay with the same original request identity.
        const row = one(
          await retryPublicationSerialization(
            () => execute`
          select outcome, receipt_json as receipt from private.create_heyreach_export(
            ${command.actor.actorMemberId}::uuid, ${command.actor.actorAuthUserId}::uuid, ${command.request.roleId}::uuid,
            ${scope}::jsonb, ${members}::jsonb, ${command.artifact.artifactId}::uuid,
            ${command.artifact.objectPath}::text, ${command.artifact.sha256}::text, ${command.artifact.sizeBytes}::bigint,
            ${command.request.idempotencyKey}::uuid, ${command.correlationId}::uuid)`,
          ),
          "receipt",
        );
        const refused = refusal(row, "receipt");
        if (refused !== null) return { outcome: refused };
        if (
          (row.outcome === "stale_selection" ||
            row.outcome === "nothing_to_export") &&
          row.receipt === null
        )
          return { outcome: row.outcome };
        const receipt =
          row.outcome === "created" || row.outcome === "replayed"
            ? parseHeyReachExportReceipt(row.receipt, command)
            : null;
        if (receipt === null) throw createError();
        if (
          row.outcome === "created" &&
          (receipt.companyId !== command.companyId ||
            receipt.rowCount !== command.members.length ||
            receipt.artifact.artifactId !== command.artifact.artifactId ||
            receipt.artifact.objectPath !== command.artifact.objectPath ||
            receipt.artifact.sha256 !== command.artifact.sha256 ||
            receipt.artifact.sizeBytes !== command.artifact.sizeBytes)
        )
          throw createError();
        return { outcome: row.outcome, receipt };
      } catch {
        throw createError();
      }
    },
    async loadCommittedExport(input) {
      let query: Readonly<{
        actor: CampaignPublicationActor;
        roleId: string;
        exportId: string;
      }>;
      try {
        const raw = publicationKeys(input, ["actor", "roleId", "exportId"]);
        query = Object.freeze({
          actor: actor(raw.actor),
          roleId: publicationUuid(raw.roleId),
          exportId: publicationUuid(raw.exportId),
        });
      } catch {
        return { outcome: "invalid_request" };
      }
      try {
        const row = one(
          await execute`select outcome, descriptor_json as descriptor from private.load_heyreach_export_download(
          ${query.actor.actorMemberId}::uuid, ${query.actor.actorAuthUserId}::uuid, ${query.roleId}::uuid, ${query.exportId}::uuid)`,
          "descriptor",
        );
        if (
          (row.outcome === "not_found" ||
            row.outcome === "actor_forbidden" ||
            row.outcome === "invalid_request") &&
          row.descriptor === null
        )
          return { outcome: row.outcome };
        const descriptor =
          row.outcome === "loaded"
            ? parseHeyReachExportDownloadDescriptor(row.descriptor, query)
            : null;
        if (descriptor === null) throw createError();
        return { outcome: "loaded", descriptor };
      } catch {
        throw createError();
      }
    },
    async loadExportHistory(input) {
      try {
        const raw = publicationKeys(input, [
          "actorMemberId",
          "actorAuthUserId",
          "roleId",
        ]);
        const query = Object.freeze({
          actorMemberId: publicationUuid(raw.actorMemberId),
          actorAuthUserId: publicationUuid(raw.actorAuthUserId),
          roleId: publicationUuid(raw.roleId),
        });
        const rows = publicationRows(
          await execute`select outcome, row_json as row from private.load_heyreach_exports(
          ${query.actorMemberId}::uuid, ${query.actorAuthUserId}::uuid, ${query.roleId}::uuid)`,
        );
        const head = publicationKeys(rows[0], ["outcome", "row"]);
        if (head.outcome !== "loaded" || head.row !== null)
          return { kind: "unavailable" };
        const history = rows.slice(1).map((raw) => {
          const row = publicationKeys(raw, ["outcome", "row"]);
          if (row.outcome !== "loaded") throw createError();
          return historyRow(row.row, query);
        });
        if (
          new Set(history.map((row) => row.exportId)).size !== history.length ||
          new Set(history.map((row) => row.fileArtifactId)).size !==
            history.length ||
          new Set(history.map((row) => row.objectPath.split("/")[0])).size >
            1 ||
          history.some((row, index) => {
            const previous = history[index - 1];
            return (
              previous !== undefined &&
              (row.createdAt.valueOf() > previous.createdAt.valueOf() ||
                (row.createdAt.valueOf() === previous.createdAt.valueOf() &&
                  row.exportId > previous.exportId))
            );
          })
        )
          throw createError();
        return { kind: "available", value: Object.freeze(history) };
      } catch (error) {
        // Preserve an explicit abort for the owning snapshot's whole-transaction retry.
        if (isPublicationSerializationFailure(error)) throw error;
        return { kind: "unavailable" };
      }
    },
  };
}
