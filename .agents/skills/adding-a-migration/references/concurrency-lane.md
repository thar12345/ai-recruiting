# Concurrency lane for a contended write

Add a lane when the change adds a write that two callers can race: a unique
claim, a lock_version compare-and-set, an admission gate, or a first write. A
pgTAP test runs in one session and cannot prove a race. The lane runs two real
sessions against the disposable local database.

## Contents

- The verifier script
- Guard flags
- Two clients and pg_blocking_pids
- The four files that change together
- Order and resets
- Running it

## The verifier script

Put it at `scripts/local/verify-<feature>-concurrency.ts`. Existing ones to
copy from:

- `scripts/local/verify-sending-observation-concurrency.ts`: the smallest, with
  the blocking assertion shown below.
- `scripts/local/verify-candidate-review-concurrency.ts`: builds its fixture
  through the production request, claim and persist doors.
- `scripts/local/verify-sending-release-authority-concurrency.ts` with
  `verify-sending-release-authority-concurrency.test.ts`: the guard is exported
  and unit tested under `pnpm test:scripts`.

Rules for the script:

1. Refuse to run unless the caller passed the guard flags.
2. Connect with `resolveLocalDatabaseConnectionUrl` from
   `scripts/database/local-database-connection.ts`, or build the URL for the
   fixed local port as `verify-sending-observation-concurrency.ts` does.
3. Build the fixture through the real doors where you can, with
   `@example.test` emails and random UUIDs.
4. Exit with `process.exitCode = 1` and a short message that carries no row
   data.

## Guard flags

Two flags appear across the existing lanes.

- `--confirm-disposable-local`: an explicit acknowledgement that the database
  may be mutated. The candidate review, release authority and effect admission
  scripts refuse without it.
- `--database-port=54322`: the local Supabase database port. The observation
  and enrollment-control scripts refuse any other value.

`scripts/local/slack-decision-concurrency.ts` accepts port `54322` only with
`--ci-owned-database` inside GitHub CI, and otherwise the private port `55832`.
A new lane should require both `--confirm-disposable-local` and
`--database-port=54322`, and should be unit tested the way
`scripts/local/verify-sending-release-authority-concurrency.test.ts` tests its
argument parser.

## Two clients and pg_blocking_pids

Use an owner client for fixtures and assertions, and two competing clients that
run the door under a different `application_name` each. Hold the first
transaction open, start the second call without awaiting it, then prove the
second one is blocked before you release the first.

```ts
await first.query("begin");
const winner = await first.query(doorSql, winnerArguments);
assert.equal(winner.rows[0]?.outcome, "settled");

const secondPid = await second.query<{ pid: number }>(
  "select pg_backend_pid() as pid",
);
const loserPromise = second.query(doorSql, loserArguments);
await new Promise((resolve) => setTimeout(resolve, 200));
const blocked = await owner.query<{ blocked: boolean }>(
  `select cardinality(pg_blocking_pids($1::integer)) > 0 as blocked`,
  [secondPid.rows[0]?.pid],
);
assert.equal(blocked.rows[0]?.blocked, true);
await first.query("commit");
const loser = await loserPromise;
assert.equal(loser.rows[0]?.outcome, "conflict");
```

That is `scripts/local/verify-sending-observation-concurrency.ts`, trimmed. The
short wait only gives the second session time to queue. The assertion on
`pg_blocking_pids` is what proves the lock, so do not replace it with a longer
sleep. After the commit, assert the final rows: one winner, a loser with the
documented outcome, nothing half written.

## The four files that change together

`scripts/infrastructure/database-workflow.test.ts` reads the others and fails
when they disagree. Change all four in one commit.

1. `package.json`: add `test:<feature>-concurrency` as
   `tsx scripts/local/verify-<feature>-concurrency.ts --database-port=54322 --confirm-disposable-local`
   (prefix with `pnpm local:members:require-empty &&` when the fixture needs an
   empty Member table, as `test:candidate-review-concurrency` does). Add the
   same step to `check:database:core` and `check:foundation`. Both are one `&&`
   chain, and the test parses each step as `pnpm <script>` with optional bare
   `--flag` words. Put `--database-port=54322` in the package script and keep
   the chain step to `pnpm test:<feature>-concurrency`.
2. `.github/workflows/database.yml`: add a step with `run: pnpm test:<feature>-concurrency ...`
   in the same position.
3. `.github/workflows/regression.yml`: the same step in the same position
   relative to the shared prefix.
4. `scripts/infrastructure/database-workflow.test.ts`: update the expected
   step lists. The test compares `check:database:core` to the steps of
   `database.yml`, `check:foundation` to `check` plus the steps of
   `regression.yml`, a fixed-length shared prefix of both workflows, and the
   reset positions. Adjust the prefix length if you insert before its end.

Run `pnpm exec tsx --test scripts/infrastructure/database-workflow.test.ts`, or
`pnpm test:scripts`, to see it pass.

## Order and resets

- Lanes run in a fixed order. `pnpm local:setup` resets the database after the
  lanes that leave rows behind (after Candidate Review concurrency, after
  `db:drift`, after backup recovery). Put a new lane where the state it leaves
  cannot break the next one, and add a `pnpm local:setup` step if it can.
- `database-workflow.test.ts` asserts which steps precede each `local:setup`
  and which step is last. Read its first two tests before choosing a position.
- A lane that needs the browser, a recovery drill or worker integration
  belongs after `backup:recovery:smoke` and `test:integration` in
  `regression.yml` only.

## Running it

Hand off to the skill `validating-a-change`. Locally this means
`pnpm local:setup`, then `pnpm test:<feature>-concurrency`, then
`pnpm check:database:core` for the full lane. These commands reset the local
Supabase database, so run them only on a disposable stack.
