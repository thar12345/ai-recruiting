import { randomBytes, randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import { parseLocalSupabasePublicStatus } from "../../../scripts/local/health.js";
import { requireNoActiveLocalMembers } from "../../../scripts/members/local-members.js";

const expectedSupabaseUrl = "http://127.0.0.1:54321";

type RuntimeMessage =
  | Readonly<{ kind: "dispose" }>
  | Readonly<{ kind: "disposed" | "failure" }>
  | Readonly<{
      kind: "ready";
      publishableKey: string;
      supabaseUrl: string;
    }>;

type PublicEnvironment = Readonly<{
  publishableKey: string;
  url: string;
}>;

type SignupRowCounts = Readonly<{
  auth_users: string;
  identities: string;
}>;

function isDisposeMessage(value: unknown): value is { kind: "dispose" } {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Reflect.get(value, "kind") === "dispose"
  );
}

function send(message: RuntimeMessage): Promise<boolean> {
  return new Promise((resolve) => {
    if (!process.connected || process.send === undefined) {
      resolve(false);
      return;
    }

    process.send(message, (error) => resolve(error === null));
  });
}

async function withOwnerClient<T>(
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: "provena_e2e_public_signup_proof",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function signupRowCounts(
  owner: Client,
  email: string,
): Promise<SignupRowCounts> {
  const result = await owner.query<SignupRowCounts>(
    `select
       (
         select pg_catalog.count(*)::text
         from auth.users as auth_user
         where pg_catalog.lower(auth_user.email) = $1::text
       ) as auth_users,
       (
         select pg_catalog.count(*)::text
         from auth.identities as identity
         where pg_catalog.lower(identity.identity_data ->> 'email') = $1::text
            or identity.user_id in (
              select auth_user.id
              from auth.users as auth_user
              where pg_catalog.lower(auth_user.email) = $1::text
            )
       ) as identities`,
    [email],
  );
  const counts = result.rows[0];
  if (counts === undefined) throw new Error("Local Auth proof failed.");
  return counts;
}

async function verifyEmptyMemberAllowlist(): Promise<void> {
  await withOwnerClient(async (owner) => {
    await owner.query("begin transaction read only");
    try {
      await owner.query("set local role provena_migrator");
      await owner.query("set local search_path = ''");
      await owner.query("set local lock_timeout = '2s'");
      await owner.query("set local statement_timeout = '10s'");
      await requireNoActiveLocalMembers({
        query: async (statement, parameters) => {
          const result =
            parameters === undefined
              ? await owner.query<Record<string, unknown>>(statement)
              : await owner.query<Record<string, unknown>>(statement, [
                  ...parameters,
                ]);
          return Object.freeze({ rows: result.rows });
        },
      });
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  });
}

function signupRowsAreAbsent(counts: SignupRowCounts): boolean {
  return counts.auth_users === "0" && counts.identities === "0";
}

async function removeSignupRows(email: string): Promise<void> {
  await withOwnerClient(async (owner) => {
    await owner.query("begin");
    try {
      await owner.query(
        `delete from auth.refresh_tokens as refresh_token
         where refresh_token.user_id in (
           select auth_user.id::text
           from auth.users as auth_user
           where pg_catalog.lower(auth_user.email) = $1::text
         )`,
        [email],
      );
      await owner.query(
        `delete from auth.sessions as session
         where session.user_id in (
           select auth_user.id
           from auth.users as auth_user
           where pg_catalog.lower(auth_user.email) = $1::text
         )`,
        [email],
      );
      await owner.query(
        `delete from auth.identities as identity
         where pg_catalog.lower(identity.identity_data ->> 'email') = $1::text
            or identity.user_id in (
              select auth_user.id
              from auth.users as auth_user
              where pg_catalog.lower(auth_user.email) = $1::text
            )`,
        [email],
      );
      await owner.query(
        `delete from auth.users as auth_user
         where pg_catalog.lower(auth_user.email) = $1::text`,
        [email],
      );
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }

    if (!signupRowsAreAbsent(await signupRowCounts(owner, email))) {
      throw new Error("Local Auth proof cleanup failed.");
    }
  });
}

async function verifyPublicPasswordSignupDenied(
  environment: PublicEnvironment,
): Promise<void> {
  const email = `signup-denial-${randomUUID()}@example.invalid`;
  const password = randomBytes(32).toString("base64url");
  let deniedByHook = false;
  let rowsAbsentAfterAttempt = false;

  try {
    await withOwnerClient(async (owner) => {
      if (!signupRowsAreAbsent(await signupRowCounts(owner, email))) {
        throw new Error("Local Auth proof preflight failed.");
      }
    });

    const response = await fetch(`${environment.url}/auth/v1/signup`, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      headers: {
        apikey: environment.publishableKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, password }),
    });
    deniedByHook = response.status === 403;
    await response.arrayBuffer();

    await withOwnerClient(async (owner) => {
      rowsAbsentAfterAttempt = signupRowsAreAbsent(
        await signupRowCounts(owner, email),
      );
    });
  } finally {
    await removeSignupRows(email);
  }

  if (!deniedByHook || !rowsAbsentAfterAttempt) {
    throw new Error("Local Auth proof failed.");
  }
}

async function run(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    process.exit(1);
  }

  let terminating = false;
  const finish = async (kind: "disposed" | "failure", success: boolean) => {
    if (terminating) return;
    terminating = true;
    const disposed = prepared.session.dispose();
    await send({ kind });
    if (process.connected) process.disconnect();
    process.exit(disposed && success ? 0 : 1);
  };

  process.once("disconnect", () => {
    if (terminating) return;
    terminating = true;
    const disposed = prepared.session.dispose();
    process.exit(disposed ? 0 : 1);
  });

  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") {
      await finish("failure", false);
      return;
    }
    await verifyEmptyMemberAllowlist();
    const status = prepared.session.runtime.runSupabase("status");
    if (status.status !== 0 || typeof status.stdout !== "string") {
      await finish("failure", false);
      return;
    }
    const publicEnvironment = parseLocalSupabasePublicStatus(status.stdout);
    if (
      publicEnvironment.url !== expectedSupabaseUrl ||
      publicEnvironment.publishableKey.length === 0
    ) {
      await finish("failure", false);
      return;
    }
    await verifyPublicPasswordSignupDenied(publicEnvironment);

    process.once("message", (message: unknown) => {
      if (isDisposeMessage(message)) {
        void finish("disposed", true);
      } else {
        void finish("failure", false);
      }
    });
    if (
      !(await send({
        kind: "ready",
        publishableKey: publicEnvironment.publishableKey,
        supabaseUrl: publicEnvironment.url,
      }))
    ) {
      await finish("failure", false);
    }
  } catch {
    await finish("failure", false);
  }
}

void run();
