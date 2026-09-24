import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { providerFreeGithubCi } from "@provena/config/provider-free-test";
import { Client } from "pg";

/** Only the named private rig or an explicitly admitted GitHub job may mutate. */
export function decisionConcurrencyPort(
  args: readonly string[],
  githubCi: boolean,
): number {
  const ports = args.filter((arg) => arg.startsWith("--database-port="));
  const port = Number(ports[0]?.slice("--database-port=".length));
  assert.equal(ports.length, 1, "Supply exactly one database port.");
  assert.ok(
    args.includes("--confirm-disposable-local") &&
      (port === 55_832 ||
        (port === 54_322 && githubCi && args.includes("--ci-owned-database"))),
    "Use private port 55832, or the explicitly admitted CI-owned database.",
  );
  return port;
}

type Receipt = Readonly<{
  outcome: string;
  decision?: Readonly<{ id: string; actorName: string | null }>;
}>;
type Fixture = Readonly<{
  slot: number;
  submission_id: string;
  nonce: string;
  lock_version: string;
  company_id: string;
  person_id: string;
  member_id: string;
  auth_user_id: string;
  lead_email: string;
  channel_id: string;
}>;

export function pendingFixtureSql(source: string, namespace: string): string {
  assert.match(namespace, /^[0-9a-f]{8}$/u);
  const marker = "-- End synthetic fixture lineage.";
  assert.equal(
    source.split(marker).length,
    2,
    "Fixture boundary must be unique.",
  );
  return source
    .split(marker)[0]!
    .replace(/^select plan\(\d+\);\n/mu, "")
    .replaceAll("17300000", namespace)
    .replaceAll("slack-delivery", `slack-race-${namespace}`)
    .replaceAll("delivery-cpl-", `race-${namespace}-cpl-`)
    .replaceAll("lead.d", `lead.${namespace}.d`)
    .replaceAll("delivery-one", `race-${namespace}-one`)
    .replaceAll("slack-recovery-original", `slack-race-${namespace}`)
    .replaceAll("C0SYNCH01", `C${namespace.toUpperCase()}`)
    .replaceAll(
      "1700000000",
      String(1_800_000_000 + Number.parseInt(namespace, 16)),
    )
    .replace(
      "'instantly', 'global', 'global'",
      `'instantly', 'workspace', '${namespace}'`,
    );
}

async function run(port: number): Promise<void> {
  const connect = (label: string) =>
    new Client({
      application_name: `slk09-${label}`,
      connectionString: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`,
      connectionTimeoutMillis: 5_000,
      query_timeout: 15_000,
      statement_timeout: 12_000,
    });
  const owner = connect("owner");
  const first = connect("first");
  const second = connect("second");
  let stage = "fixture";
  await Promise.all([owner.connect(), first.connect(), second.connect()]);
  try {
    const source = await readFile(
      new URL(
        "../../supabase/tests/173_slack_decisions.test.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await owner.query(pendingFixtureSql(source, randomUUID().slice(0, 8)));
    const fixtures = (
      await owner.query<Fixture>(
        `select slot.slot, submission.id as submission_id,
        submission.action_reference_nonce as nonce, submission.lock_version,
        slot.company_id, slot.person_id, slot.lead_email,
        channel.channel_id,
        pg_temp.tid(11) as member_id, pg_temp.tid(1) as auth_user_id
       from ts slot join app.submissions submission
         on submission.id=pg_temp.k('sub-'||slot.slot)
       join app.slack_channels channel on channel.id=submission.slack_channel_id
       order by slot.slot`,
      )
    ).rows;
    assert.equal(fixtures.length, 5);
    await owner.query("commit");
    const firstPid = (
      await first.query<{ pid: number }>("select pg_backend_pid() pid")
    ).rows[0]!.pid;
    const secondPid = (
      await second.query<{ pid: number }>("select pg_backend_pid() pid")
    ).rows[0]!.pid;
    const waitForBlock = async () => {
      for (let attempt = 0; attempt < 250; attempt += 1) {
        const blocked = await owner.query<{ blocked: boolean }>(
          "select $1::integer=any(pg_blocking_pids($2::integer)) blocked",
          [firstPid, secondPid],
        );
        if (blocked.rows[0]?.blocked) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.fail("Concurrent command did not reach its row-lock checkpoint.");
    };
    const decide = async (
      client: Client,
      fixture: Fixture,
      kind: "approve" | "pass",
      alreadyKnown = false,
    ): Promise<Receipt> => {
      const row = (
        await client.query<{ receipt: Receipt }>(
          `select private.record_submission_decision($1,$2,$7,$3,
          'T0CLIENT1',$8,$9,$4,$5::text[],null,$6) receipt`,
          [
            fixture.submission_id,
            fixture.nonce,
            randomUUID(),
            kind,
            kind === "approve"
              ? []
              : [alreadyKnown ? "already_known" : "location"],
            randomUUID(),
            fixture.channel_id,
            client === first ? "U0FIRST01" : "U0SECOND1",
            client === first
              ? "Synthetic first client"
              : "Synthetic second client",
          ],
        )
      ).rows[0];
      assert.ok(row);
      return row.receipt;
    };
    const withdraw = async (
      client: Client,
      fixture: Fixture,
    ): Promise<Receipt> => {
      const row = (
        await client.query<Receipt>(
          "select outcome from private.withdraw_submission($1,$2,$3,$4,$5,$6)",
          [
            fixture.member_id,
            fixture.auth_user_id,
            fixture.submission_id,
            fixture.lock_version,
            randomUUID(),
            randomUUID(),
          ],
        )
      ).rows[0];
      assert.ok(row);
      return row;
    };
    const beginPair = async () => {
      await first.query("begin; set local role provena_web");
      await second.query("begin; set local role provena_web");
    };
    const race = async (
      fixture: Fixture,
      winner: (client: Client, fixture: Fixture) => Promise<Receipt>,
      loser: (client: Client, fixture: Fixture) => Promise<Receipt>,
      winnerOutcome: string,
      loserOutcome: string,
    ) => {
      await beginPair();
      const won = await winner(first, fixture);
      assert.equal(won.outcome, winnerOutcome);
      const waiting = loser(second, fixture).then(
        (value) => ({ value, error: null }),
        (error: unknown) => ({ value: null, error }),
      );
      await waitForBlock();
      await first.query("commit");
      const lost = await waiting;
      assert.equal(
        lost.error,
        null,
        "Concurrent transaction must not deadlock.",
      );
      assert.equal(lost.value?.outcome, loserOutcome);
      await second.query("commit");
      if (loserOutcome === "already_decided")
        assert.equal(lost.value?.decision?.id, won.decision?.id);
      if (loserOutcome === "already_decided")
        assert.equal(lost.value?.decision?.actorName, "Synthetic first client");
    };
    stage = "two decisions";
    await race(
      fixtures[0]!,
      (c, f) => decide(c, f, "approve"),
      (c, f) => decide(c, f, "pass"),
      "recorded",
      "already_decided",
    );
    stage = "withdrawal wins";
    await race(
      fixtures[1]!,
      withdraw,
      (c, f) => decide(c, f, "approve"),
      "withdrawn",
      "withdrawn",
    );
    stage = "decision wins";
    await race(
      fixtures[2]!,
      (c, f) => decide(c, f, "approve"),
      withdraw,
      "recorded",
      "not_pending",
    );

    // Hold Sending's first lock, then queue Already known. A command that took
    // descendants or the Submission first would deadlock against this cascade.
    stage = "Already known lock order";
    const fixture = fixtures[3]!;
    await beginPair();
    await first.query("set local role provena_migrator");
    await first.query(
      "select 1 from app.companies where id=$1 for no key update",
      [fixture.company_id],
    );
    const waiting = decide(second, fixture, "pass", true).then(
      (value) => ({ value, error: null }),
      (error: unknown) => ({ value: null, error }),
    );
    await waitForBlock();
    await first.query("set local role provena_web");
    const suppression = await first.query<{ outcome: string }>(
      `select outcome from private.apply_company_suppression($1,$2,$3,
        'Synthetic race person','client_dnc','manual',$4::jsonb,now(),$5)`,
      [
        fixture.member_id,
        fixture.auth_user_id,
        fixture.company_id,
        JSON.stringify([
          {
            kind: "email",
            rawValue: fixture.lead_email,
            normalizedValue: fixture.lead_email,
          },
        ]),
        randomUUID(),
      ],
    );
    assert.equal(suppression.rows[0]?.outcome, "created");
    await first.query("commit");
    const raced = await waiting;
    assert.equal(
      raced.error,
      null,
      "Already known follows canonical suppression lock order.",
    );
    assert.equal(raced.value?.outcome, "recorded");
    await second.query("commit");
    const counts = await owner.query<{ count: number }>(
      "select count(*)::int count from app.submission_decisions where submission_id=any($1::uuid[])",
      [fixtures.map((fixture) => fixture.submission_id)],
    );
    assert.equal(counts.rows[0]?.count, 3);
    process.stdout.write(
      "Slack decisions: one winner, both withdrawal orders, and canonical Already known suppression ordering passed.\n",
    );
  } catch (error) {
    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string" &&
      /^[A-Z0-9_]+$/u.test(error.code)
        ? error.code
        : "verification";
    throw new Error(`Slack decision concurrency failed at ${stage} (${code}).`);
  } finally {
    await Promise.allSettled([
      first.query("rollback"),
      second.query("rollback"),
      owner.query("rollback"),
    ]);
    await Promise.allSettled([owner.end(), first.end(), second.end()]);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void run(
    decisionConcurrencyPort(process.argv.slice(2), providerFreeGithubCi()),
  ).catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Slack decision concurrency verification failed."}\n`,
    );
    process.exitCode = 1;
  });
}
