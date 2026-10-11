import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import { parseLocalSupabasePublicStatus } from "../../../scripts/local/health.js";
import {
  AgentSessionActiveError,
  agentSessionDirectory,
  agentSessionRecordFor,
  claimAgentSession,
  readAgentSession,
  releaseAgentSession,
  writeAgentStorageState,
  type AgentSessionRecord,
} from "../../../scripts/local/agent-session-state.js";
import {
  createSyntheticSession,
  expectedSupabaseUrl,
  removeSyntheticMember,
  type LocalAuthRuntime,
} from "./synthetic-member-session";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const directory = agentSessionDirectory(repositoryRoot);
const agentPersona = Object.freeze({
  displayName: "Agent Tester",
  emailPrefix: "agent",
  initials: "AT",
});
const startFailure =
  "The agent session could not start. Run pnpm local:health, then pnpm agent:session:end.";
const endFailure =
  "The agent session could not be removed. Run pnpm local:setup to reset the local stack.";

function readLocalAuthRuntime(): Promise<LocalAuthRuntime> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    return Promise.reject(new Error(startFailure));
  }
  return (async () => {
    try {
      const topology = await verifyLocalSupabaseTopology(
        prepared.session.runtime,
      );
      if (!("state" in topology) || topology.state !== "ready") {
        throw new Error(startFailure);
      }
      const status = prepared.session.runtime.runSupabase("status");
      if (status.status !== 0 || typeof status.stdout !== "string") {
        throw new Error(startFailure);
      }
      const publicEnvironment = parseLocalSupabasePublicStatus(status.stdout);
      if (
        publicEnvironment.url !== expectedSupabaseUrl ||
        publicEnvironment.publishableKey.length === 0
      ) {
        throw new Error(startFailure);
      }
      return Object.freeze({
        publishableKey: publicEnvironment.publishableKey,
        supabaseUrl: publicEnvironment.url,
      });
    } finally {
      prepared.session.dispose();
    }
  })();
}

async function removeMember(record: AgentSessionRecord): Promise<void> {
  await removeSyntheticMember(
    Object.freeze({
      authUserId: record.authUserId,
      identityId: record.identityId,
      memberId: record.memberId,
    }),
    record.allowlistEmail,
  );
}

async function start(): Promise<void> {
  const runtime = await readLocalAuthRuntime();
  const ids = Object.freeze({
    authUserId: randomUUID(),
    identityId: randomUUID(),
    memberId: randomUUID(),
  });
  const record = agentSessionRecordFor(ids);
  await claimAgentSession(directory, record);

  try {
    const session = await createSyntheticSession(runtime, ids, agentPersona);
    const storageFile = await writeAgentStorageState(
      directory,
      session.storageState,
    );
    console.log(
      [
        `Signed in as ${session.member.email} (${session.member.displayName}).`,
        `Browser storage state: ${path.relative(repositoryRoot, storageFile)}`,
        "Open the app at http://127.0.0.1:3000, not localhost: the session cookies are set for 127.0.0.1.",
        "End the session with pnpm agent:session:end.",
      ].join("\n"),
    );
  } catch {
    await removeMember(record).catch(() => undefined);
    await releaseAgentSession(directory).catch(() => undefined);
    throw new Error(startFailure);
  }
}

async function end(): Promise<void> {
  const record = await readAgentSession(directory);
  if (record === null) {
    console.log("No agent session is active.");
    return;
  }
  try {
    await removeMember(record);
  } catch {
    throw new Error(endFailure);
  }
  await releaseAgentSession(directory);
  console.log(`Removed ${record.email} and its browser session.`);
}

async function main(command: string | undefined): Promise<number> {
  try {
    if (command === "start") {
      await start();
      return 0;
    }
    if (command === "end") {
      await end();
      return 0;
    }
    console.error("Usage: agent-session.ts start|end");
    return 2;
  } catch (error) {
    console.error(
      error instanceof AgentSessionActiveError ||
        (error instanceof Error &&
          (error.message === startFailure || error.message === endFailure))
        ? error.message
        : command === "end"
          ? endFailure
          : startFailure,
    );
    return 1;
  }
}

void main(process.argv[2]).then((exitCode) => {
  process.exitCode = exitCode;
});
