import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

// An agent session is one synthetic Member signed into the local stack for an
// agent to drive the web app. Its record is written before the Member exists,
// so `pnpm agent:session:end` can remove whatever a failed start left behind.

export const agentSessionDirectoryName = ".provena-agent";
export const agentSessionRecordName = "session.json";
export const agentStorageStateName = "storage-state.json";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export type AgentSessionRecord = Readonly<{
  allowlistEmail: string;
  authUserId: string;
  email: string;
  identityId: string;
  memberId: string;
  version: 1;
}>;

export class AgentSessionActiveError extends Error {
  constructor() {
    super(
      "An agent session is already active. Run pnpm agent:session:end first.",
    );
  }
}

export function agentSessionDirectory(repositoryRoot: string): string {
  return path.join(repositoryRoot, agentSessionDirectoryName);
}

export function agentSessionRecordFor(
  ids: Readonly<{ authUserId: string; identityId: string; memberId: string }>,
): AgentSessionRecord {
  return parseAgentSessionRecord({
    allowlistEmail: `agent-allowlist-${ids.memberId}@example.invalid`,
    authUserId: ids.authUserId,
    email: `agent-${ids.memberId}@example.invalid`,
    identityId: ids.identityId,
    memberId: ids.memberId,
    version: 1,
  });
}

export function parseAgentSessionRecord(value: unknown): AgentSessionRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("The agent session record is invalid.");
  }
  const record = value as Record<string, unknown>;
  const { allowlistEmail, authUserId, email, identityId, memberId, version } =
    record;
  if (
    Object.keys(record).length !== 6 ||
    version !== 1 ||
    typeof authUserId !== "string" ||
    typeof identityId !== "string" ||
    typeof memberId !== "string" ||
    !uuidPattern.test(authUserId) ||
    !uuidPattern.test(identityId) ||
    !uuidPattern.test(memberId) ||
    email !== `agent-${memberId}@example.invalid` ||
    allowlistEmail !== `agent-allowlist-${memberId}@example.invalid`
  ) {
    throw new Error("The agent session record is invalid.");
  }

  return Object.freeze({
    allowlistEmail,
    authUserId,
    email,
    identityId,
    memberId,
    version,
  });
}

export async function claimAgentSession(
  directory: string,
  record: AgentSessionRecord,
): Promise<void> {
  await mkdir(directory, { mode: 0o700, recursive: true });
  try {
    await writeFile(
      path.join(directory, agentSessionRecordName),
      `${JSON.stringify(record, null, 2)}\n`,
      { flag: "wx", mode: 0o600 },
    );
  } catch (error) {
    if (isErrorCode(error, "EEXIST")) throw new AgentSessionActiveError();
    throw error;
  }
}

export async function readAgentSession(
  directory: string,
): Promise<AgentSessionRecord | null> {
  let text: string;
  try {
    text = await readFile(path.join(directory, agentSessionRecordName), "utf8");
  } catch (error) {
    if (isErrorCode(error, "ENOENT")) return null;
    throw error;
  }
  return parseAgentSessionRecord(JSON.parse(text));
}

export async function writeAgentStorageState(
  directory: string,
  storageState: unknown,
): Promise<string> {
  const file = path.join(directory, agentStorageStateName);
  await writeFile(file, `${JSON.stringify(storageState, null, 2)}\n`, {
    mode: 0o600,
  });
  return file;
}

// Evidence under the directory survives so it can still be uploaded.
export async function releaseAgentSession(directory: string): Promise<void> {
  await rm(path.join(directory, agentStorageStateName), { force: true });
  await rm(path.join(directory, agentSessionRecordName), { force: true });
}

function isErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    Reflect.get(error, "code") === code
  );
}
