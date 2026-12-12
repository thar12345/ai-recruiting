import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseRoleHiringManagerConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

const editSql =
  "select outcome from private.update_role_hiring_manager($1::uuid,$2::uuid,$3::uuid,null,$4::text,null,$5::text,$6::uuid)";
const inviteSql =
  "select private.create_booking_connect_invitation($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::uuid,$7::uuid)->>'outcome' as outcome";

function client(name: string) {
  return new Client({
    application_name: `provena_role_hiring_manager_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
}

async function blocked(owner: Client, pid: number) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const state = await owner.query<{ blocked: boolean }>(
      "select cardinality(pg_blocking_pids($1::integer))>0 as blocked",
      [pid],
    );
    if (state.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Hiring manager contender did not block.");
}

/** Runs `winner` in `first`, proves `loser` waits on it in `second`, then commits both. */
async function race(
  owner: Client,
  first: Client,
  second: Client,
  secondPid: number,
  winner: Readonly<{ sql: string; values: readonly unknown[] }>,
  loser: Readonly<{ sql: string; values: readonly unknown[] }>,
): Promise<readonly [string | undefined, string | undefined]> {
  await first.query("begin");
  await first.query("set local role provena_web");
  const won = await first.query<{ outcome: string }>(winner.sql, [
    ...winner.values,
  ]);
  await second.query("begin");
  await second.query("set local role provena_web");
  const waiting = second
    .query<{ outcome: string }>(loser.sql, [...loser.values])
    .then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting;
    throw error;
  }
  const lost = await waiting;
  if ("error" in lost) throw new Error("Hiring manager contender failed.");
  await second.query("commit");
  return [won.rows[0]?.outcome, lost.result.rows[0]?.outcome];
}

function tokenHash(): string {
  return createHash("sha256").update(randomUUID()).digest("hex");
}

async function main() {
  if (!parseRoleHiringManagerConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  const owner = client("owner"),
    first = client("first"),
    second = client("second");
  const auth = randomUUID(),
    member = randomUUID(),
    company = randomUUID(),
    suffix = randomUUID().slice(0, 8);
  const address = (label: string) => `hm-lane-${label}-${suffix}@example.test`;
  const roles = {
    editFirst: randomUUID(),
    inviteFirst: randomUUID(),
    sharedOne: randomUUID(),
    sharedTwo: randomUUID(),
    workerOrder: randomUUID(),
    keyShare: randomUUID(),
  } as const;
  const invitationStatuses = async (email: string) =>
    (
      await owner.query<{ status: string }>(
        "select status from app.booking_connect_invitations where company_id=$1::uuid and email=$2 order by created_at,id",
        [company, email],
      )
    ).rows.map((row) => row.status);
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
    );
    await owner.query("begin");
    await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Hiring Manager Editor','active')",
      [member, auth, `hm-lane-member-${suffix}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,$2,$3,'UTC',$4::uuid)",
      [company, `Hiring manager lane ${suffix}`, `hm-lane-${suffix}`, member],
    );
    for (const [role, email] of [
      [roles.editFirst, address("edit-first")],
      [roles.inviteFirst, address("invite-first")],
      [roles.sharedOne, address("shared")],
      [roles.sharedTwo, address("shared")],
      [roles.workerOrder, address("worker-order")],
      [roles.keyShare, address("key-share")],
    ] as const)
      await owner.query(
        "insert into app.roles(id,company_id,title,status,time_zone,hiring_manager_email,created_by_member_id) values($1::uuid,$2::uuid,'Hiring manager lane role','active','UTC',$3,$4::uuid)",
        [role, company, email, member],
      );
    await owner.query("commit");
    const pid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    assert.ok(pid.rows[0]);
    const secondPid = pid.rows[0].pid;

    // An edit replacing an address holds the Company, so a link created for
    // that address at the same moment waits and then finds no live Role for it.
    assert.deepEqual(
      await race(
        owner,
        first,
        second,
        secondPid,
        {
          sql: editSql,
          values: [
            member,
            auth,
            roles.editFirst,
            address("edit-first"),
            address("edit-first-new"),
            randomUUID(),
          ],
        },
        {
          sql: inviteSql,
          values: [
            member,
            auth,
            company,
            address("edit-first"),
            tokenHash(),
            randomUUID(),
            randomUUID(),
          ],
        },
      ),
      ["updated", "not_found"],
    );
    assert.deepEqual(await invitationStatuses(address("edit-first")), []);

    // A link created first is visible to the edit that waited for it, which
    // revokes it.
    assert.deepEqual(
      await race(
        owner,
        first,
        second,
        secondPid,
        {
          sql: inviteSql,
          values: [
            member,
            auth,
            company,
            address("invite-first"),
            tokenHash(),
            randomUUID(),
            randomUUID(),
          ],
        },
        {
          sql: editSql,
          values: [
            member,
            auth,
            roles.inviteFirst,
            address("invite-first"),
            address("invite-first-new"),
            randomUUID(),
          ],
        },
      ),
      ["accepted", "updated"],
    );
    assert.deepEqual(await invitationStatuses(address("invite-first")), [
      "revoked",
    ]);

    // Two Roles share an address and both edits replace it: the second edit
    // sees the first one's change and revokes the address's link.
    await first.query("begin");
    await first.query("set local role provena_web");
    const shared = await first.query<{ outcome: string }>(inviteSql, [
      member,
      auth,
      company,
      address("shared"),
      tokenHash(),
      randomUUID(),
      randomUUID(),
    ]);
    assert.equal(shared.rows[0]?.outcome, "accepted");
    await first.query("commit");
    assert.deepEqual(
      await race(
        owner,
        first,
        second,
        secondPid,
        {
          sql: editSql,
          values: [
            member,
            auth,
            roles.sharedOne,
            address("shared"),
            address("shared-one"),
            randomUUID(),
          ],
        },
        {
          sql: editSql,
          values: [
            member,
            auth,
            roles.sharedTwo,
            address("shared"),
            address("shared-two"),
            randomUUID(),
          ],
        },
      ),
      ["updated", "updated"],
    );
    assert.deepEqual(await invitationStatuses(address("shared")), ["revoked"]);

    // A sourcing worker locks the Company and then the Role. The edit waits for
    // the Company before it takes the Role, so the worker gets the Role and the
    // two do not deadlock.
    await first.query("begin");
    await first.query("set local role provena_migrator");
    await first.query(
      "select 1 from app.companies where id=$1::uuid for share",
      [company],
    );
    await second.query("begin");
    await second.query("set local role provena_web");
    const editWaiting = second
      .query<{ outcome: string }>(editSql, [
        member,
        auth,
        roles.workerOrder,
        address("worker-order"),
        address("worker-order-new"),
        randomUUID(),
      ])
      .then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
    try {
      await blocked(owner, secondPid);
      await first.query(
        "select 1 from app.roles where id=$1::uuid for no key update",
        [roles.workerOrder],
      );
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await editWaiting;
      throw error;
    }
    const afterWorker = await editWaiting;
    if ("error" in afterWorker)
      throw new Error("Hiring manager edit failed behind a worker.");
    assert.equal(afterWorker.result.rows[0]?.outcome, "updated");
    await second.query("commit");

    // A foreign-key check takes a key-share lock on the Company; the edit does
    // not wait for it.
    await first.query("begin");
    await first.query("set local role provena_migrator");
    await first.query(
      "select 1 from app.companies where id=$1::uuid for key share",
      [company],
    );
    await second.query("begin");
    await second.query("set local role provena_web");
    const beside = await second.query<{ outcome: string }>(editSql, [
      member,
      auth,
      roles.keyShare,
      address("key-share"),
      address("key-share-new"),
      randomUUID(),
    ]);
    assert.equal(beside.rows[0]?.outcome, "updated");
    await second.query("commit");
    await first.query("commit");
    console.log("Role hiring manager concurrency passed.");
  } finally {
    for (const connection of [first, second, owner]) {
      await connection.query("rollback").catch(() => undefined);
      await connection.end().catch(() => undefined);
    }
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  main().catch(() => {
    console.error("Role hiring manager concurrency failed.");
    process.exitCode = 1;
  });
