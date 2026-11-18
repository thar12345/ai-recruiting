import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  Releases,
  SOAK_MS,
  SAMPLE_GAP_MS,
  branch,
  canPromote,
  compatible,
  enabled,
  observationStart,
  object,
  parseState,
  schemaWindow,
} from "./release-batches.ts";
import type { Api, Batch, State } from "./release-batches.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const D = "d".repeat(40);
const NOW = Date.parse("2026-10-11T12:00:00Z");
const REPO = "example/recruiting";
const LOG = `https://github.com/${REPO}/actions/runs/7`;
const contract = readFileSync(
  new URL(
    "../../packages/database/src/schema-compatibility.ts",
    import.meta.url,
  ),
  "utf8",
);
function batch(
  state: State = { phase: "healthy", run: 7, attempt: 1, start: NOW - SOAK_MS },
): Batch {
  return {
    id: 42,
    sha: B,
    previous: A,
    created: NOW - SOAK_MS - 60_000,
    updated: NOW,
    state,
  };
}
class Fake implements Api {
  calls: { method: string; path: string; body: unknown }[] = [];
  records: { state: State; created: number }[] = [];
  exists = true;
  now = NOW;
  branchSha = B;
  uncertain = false;
  issues: unknown[] = [];
  green = new Set([B, C]);
  parents = new Map<string, string[]>([
    [C, [B]],
    [B, [A]],
  ]);
  targetContract = contract;
  run: Record<string, unknown> = {
    path: ".github/workflows/deploy-staging.yml",
    head_sha: B,
    head_branch: branch(B),
    event: "workflow_dispatch",
    run_attempt: 1,
    status: "completed",
    conclusion: "success",
  };
  constructor(state?: State) {
    if (state?.phase === "healthy" || state?.phase.startsWith("observe_"))
      this.run.path = ".github/workflows/observe-release-batch.yml";
    if (state?.phase.startsWith("production_"))
      this.run.path = ".github/workflows/deploy-production.yml";
    if (state) this.records.push({ state, created: NOW });
    else this.exists = false;
  }
  async call(
    method: "GET" | "POST" | "PATCH",
    full: string,
    body?: unknown,
  ): Promise<unknown> {
    const path = full.replace(`repos/${REPO}/`, "");
    this.calls.push({ method, path, body });
    if (method === "GET") {
      if (path.startsWith("environments/")) {
        if (path.includes("deployment-branch-policies")) {
          const names = path.includes("staging")
            ? ["main", "release-candidate/*"]
            : ["release-candidate/*"];
          return {
            total_count: names.length,
            branch_policies: names.map((name) => ({ name, type: "branch" })),
          };
        }
        return {
          deployment_branch_policy: {
            protected_branches: false,
            custom_branch_policies: true,
          },
        };
      }
      if (path.startsWith("deployments?"))
        return this.exists
          ? [
              {
                id: 42,
                sha: B,
                created_at: new Date(NOW - SOAK_MS).toISOString(),
                task: "provena-release-batch",
                environment: "release-batch",
                payload: { version: 1, source: B, previous: A },
              },
            ]
          : [];
      if (path.startsWith("deployments/42/statuses")) {
        const last = this.records.at(-1);
        return last
          ? [
              {
                description: JSON.stringify(last.state),
                created_at: new Date(last.created).toISOString(),
              },
            ]
          : [];
      }
      if (path.startsWith("git/ref/heads/release-candidate/"))
        return { object: { sha: this.branchSha } };
      if (path === "git/ref/heads/main") return { object: { sha: C } };
      if (path.startsWith("git/commits/")) {
        const sha = path.slice("git/commits/".length);
        return {
          sha,
          parents: (this.parents.get(sha) ?? []).map((sha) => ({ sha })),
        };
      }
      if (path.startsWith("git/matching-refs/")) return [];
      if (path.startsWith("compare/")) return { status: "ahead" };
      if (path.startsWith("actions/runs/")) return this.run;
      if (path.startsWith("actions/workflows/")) {
        if (path.includes("head_sha=")) {
          const source = new URLSearchParams(path.split("?")[1]).get(
            "head_sha",
          );
          return {
            workflow_runs: [
              {
                id: 8,
                head_sha: source,
                head_branch: "main",
                event: "push",
                status: "completed",
                conclusion:
                  source && this.green.has(source) ? "success" : "failure",
              },
            ],
          };
        }
        if (path.includes("status=success"))
          return {
            workflow_runs: [
              {
                id: 6,
                head_sha: path.includes("deploy-production") ? D : A,
                head_branch: path.includes("deploy-production")
                  ? "production-release"
                  : "main",
                status: "completed",
                conclusion: "success",
              },
            ],
          };
        return { workflow_runs: [] };
      }
      if (path.startsWith("contents/")) {
        const source = path.includes("production-release.json")
          ? JSON.stringify({ releaseSha: A })
          : path.includes("schema-compatibility")
            ? path.endsWith(`ref=${B}`) || path.endsWith(`ref=${C}`)
              ? this.targetContract
              : contract
            : "workflow";
        return {
          encoding: "base64",
          content: Buffer.from(source).toString("base64"),
        };
      }
      if (path.startsWith("issues?")) return this.issues;
    }
    if (method === "POST") {
      if (path === "deployments") {
        this.exists = true;
        return { id: 42, created_at: new Date(this.now).toISOString() };
      }
      if (path === "deployments/42/statuses") {
        this.records.push({
          state: parseState(object(body).description),
          created: this.now,
        });
        return {};
      }
      if (path.includes("/dispatches") && this.uncertain)
        throw new Error("uncertain_response");
      if (path === "git/refs") {
        this.branchSha = String(object(body).sha);
        return {};
      }
      if (path === "issues") this.issues.push(body);
      return {};
    }
    throw new Error(`Unexpected fake call: ${method} ${path}`);
  }
  service() {
    return new Releases(this, REPO, LOG, () => this.now);
  }
  writes(part: string) {
    return this.calls.filter(
      (call) => call.method === "POST" && call.path.includes(part),
    );
  }
}

test("gate is absent-off, exact-1-on, and rejects ambiguous values", () => {
  assert.equal(enabled(""), false);
  assert.equal(enabled("1"), true);
  for (const value of ["true", "0", " 1"]) assert.throws(() => enabled(value));
});
test("two hours are measured from observation, with a recent passing sample", () => {
  assert.equal(canPromote(batch(), NOW), true);
  assert.equal(canPromote(batch(), NOW - 1), false);
  assert.equal(canPromote(batch(), NOW + 16 * 60_000), false);
  assert.equal(
    canPromote(batch({ phase: "staging_running", run: 7, attempt: 1 }), NOW),
    false,
  );
  assert.equal(
    canPromote(
      batch({ phase: "healthy", run: 7, attempt: 1, start: NOW - SOAK_MS + 1 }),
      NOW,
    ),
    false,
  );
});
test("missed observations restart the healthy window rather than counting unobserved time", () => {
  assert.equal(
    observationStart(batch(), NOW + SAMPLE_GAP_MS + 1),
    NOW + SAMPLE_GAP_MS + 1,
  );
  assert.equal(observationStart(batch(), NOW + 60_000), NOW - SOAK_MS);
});
test("schema-floor transitions require maintenance; compatible additions can deploy", () => {
  const serving = schemaWindow(contract);
  assert.equal(compatible(serving, serving), true);
  assert.equal(
    compatible(
      { ...serving, floor: serving.maximum + 1, maximum: serving.maximum + 1 },
      serving,
    ),
    false,
  );
  assert.throws(() => schemaWindow("unparseable"));
});
test("malformed state and missing run identity fail closed", () => {
  for (const value of [
    '{"phase":"unknown"}',
    '{"phase":"healthy"}',
    '{"phase":"healthy","run":1,"attempt":1,"bypass":true}',
    '{"phase":"blocked","reason":"private body"}',
  ])
    assert.throws(() => parseState(value));
});
test("pause performs no API reads or mutations", async () => {
  const api = new Fake();
  await api.service().tick("");
  assert.equal(api.calls.length, 0);
});
test("new merges coalesce to the newest exact green main SHA", async () => {
  const api = new Fake();
  api.green.delete(C);
  await api.service().tick("1");
  assert.equal(object(api.writes("git/refs")[0]?.body).sha, B);
  const dispatch = object(api.writes("dispatches")[0]?.body);
  assert.equal(dispatch.ref, branch(B));
  assert.deepEqual(dispatch.inputs, { release_batch: "42" });
  assert.ok(
    api.calls.findIndex((call) => call.path === "deployments/42/statuses") <
      api.calls.findIndex((call) => call.path.endsWith("/dispatches")),
  );
});
test("a large unproven merge leaves the released main commit as the stopping point", async () => {
  const api = new Fake();
  const topic = Array.from({ length: 100 }, (_, index) =>
    (index + 1).toString(16).padStart(40, "0"),
  );
  let parent = A;
  for (const sha of topic) {
    api.parents.set(sha, [parent]);
    parent = sha;
  }
  api.parents.set(C, [A, parent]);
  api.green.delete(C);
  await api.service().tick("1");
  assert.equal(api.writes("").length, 0);
  assert.equal(
    api.calls.filter(({ path }) => path.includes("head_sha=")).length,
    1,
  );

  api.green.add(C);
  await api.service().tick("1");
  assert.equal(object(api.writes("git/refs")[0]?.body).sha, C);
  assert.equal(object(api.writes("dispatches")[0]?.body).ref, branch(C));
});
test("schema maintenance blocks before staging and creates an actionable issue", async () => {
  const api = new Fake();
  api.green.delete(C);
  const nextRevision = schemaWindow(contract).maximum + 1;
  api.targetContract = contract.replace(
    /(export const (?:MAX_SCHEMA_REVISION|MINIMUM_RUNTIME_SCHEMA_REVISION) = )"[0-9]{14}"/gu,
    `$1"${nextRevision}"`,
  );
  await api.service().tick("1");
  assert.equal(api.records.at(-1)?.state.reason, "maintenance_required");
  assert.equal(api.writes("dispatches").length, 0);
  assert.equal(api.writes("issues").length, 1);
});
test("a restarted controller never repeats an uncertain workflow dispatch", async () => {
  const api = new Fake({ phase: "staging_requested" });
  api.uncertain = true;
  await assert.rejects(api.service().tick("1"));
  assert.equal(api.records.at(-1)?.state.phase, "staging_dispatching");
  await api.service().tick("1");
  assert.equal(api.writes("dispatches").length, 1);
  api.now += SAMPLE_GAP_MS + 1;
  await api.service().tick("1");
  assert.equal(api.records.at(-1)?.state.reason, "dispatch_not_claimed");
});
test("production promotes the held SHA when main has advanced", async () => {
  const api = new Fake({
    phase: "healthy",
    run: 7,
    attempt: 1,
    start: NOW - SOAK_MS,
  });
  await api.service().tick("1");
  assert.equal(object(api.writes("dispatches")[0]?.body).ref, branch(B));
  assert.equal(api.records.at(-1)?.state.sample, NOW);
});
test("staging replacement or loss of exact main CI blocks promotion", async () => {
  for (const replace of [true, false]) {
    const api = new Fake({
      phase: "healthy",
      run: 7,
      attempt: 1,
      start: NOW - SOAK_MS,
    });
    if (replace) api.branchSha = C;
    else api.green.delete(B);
    await api.service().tick("1");
    assert.equal(
      api.records.at(-1)?.state.reason,
      "candidate_validation_failed",
    );
    assert.equal(api.writes("dispatches").length, 0);
  }
});
test("failed staging or observations pause the lane", async () => {
  for (const phase of [
    "staging_running",
    "observe_running",
    "production_running",
    "healthy",
  ] as const) {
    const api = new Fake({ phase, run: 7, attempt: 1 });
    api.run.conclusion = "failure";
    await api.service().tick("1");
    assert.equal(api.records.at(-1)?.state.phase, "blocked");
  }
});
test("successful staging starts observation without occupying a waiting runner", async () => {
  const api = new Fake({ phase: "staging_running", run: 7, attempt: 1 });
  await api.service().tick("1");
  assert.equal(api.records.at(-1)?.state.phase, "observe_dispatching");
});
test("manual releases cannot replace a held staging batch", async () => {
  await assert.rejects(
    new Fake({ phase: "healthy", run: 7, attempt: 1 }).service().manual(""),
    /manual_release_blocked/u,
  );
  await new Fake().service().manual("");
});
test("child claims reject wrong SHA, reruns, paused gates and duplicate execution", async () => {
  const api = new Fake({ phase: "staging_dispatching" });
  const releases = api.service();
  api.run.status = "in_progress";
  await assert.rejects(
    releases.claim("staging", 42, C, `refs/heads/${branch(C)}`, 7, 1, "1"),
  );
  await assert.rejects(
    releases.claim("staging", 42, B, `refs/heads/${branch(B)}`, 7, 2, "1"),
  );
  await assert.rejects(
    releases.claim("staging", 42, B, `refs/heads/${branch(B)}`, 7, 1, ""),
  );
  await releases.claim("staging", 42, B, `refs/heads/${branch(B)}`, 7, 1, "1");
  await assert.rejects(
    releases.claim("staging", 42, B, `refs/heads/${branch(B)}`, 8, 1, "1"),
  );
});
test("queued production cannot use an expired observation", async () => {
  const api = new Fake({
    phase: "production_dispatching",
    start: NOW - SOAK_MS,
    sample: NOW - 16 * 60_000,
  });
  await assert.rejects(
    api
      .service()
      .claim("production", 42, B, `refs/heads/${branch(B)}`, 7, 1, "1"),
    /soak_denied/u,
  );
});
test("only the claiming observer may record success", async () => {
  const api = new Fake({ phase: "observe_running", run: 7, attempt: 1 });
  await assert.rejects(api.service().observed(42, 8, 1));
  await api.service().observed(42, 7, 1);
  assert.equal(api.records.at(-1)?.state.phase, "healthy");
});
test("an observer queue delay cannot hide a gap between successful samples", async () => {
  for (const delay of [0, 25 * 60_000]) {
    const start = NOW - 60 * 60_000;
    const api = new Fake({ phase: "healthy", run: 7, attempt: 1, start });
    api.now += 10 * 60_000;
    await api.service().tick("1");
    assert.equal(api.records.at(-1)?.state.sample, NOW);
    api.now += delay;
    api.run.status = "in_progress";
    await api
      .service()
      .claim("observe", 42, B, `refs/heads/${branch(B)}`, 7, 1, "1");
    assert.equal(api.records.at(-1)?.state.sample, NOW);
    await api.service().observed(42, 7, 1);
    assert.equal(api.records.at(-1)?.state.start, delay ? api.now : start);
  }
});
test("run identity is bound to candidate, branch, event and attempt", async () => {
  const api = new Fake({ phase: "staging_running", run: 7, attempt: 1 });
  api.run.head_sha = C;
  await assert.rejects(api.service().tick("1"), /run_identity_mismatch/u);
});
test("acknowledgment requires a paused, blocked lane with no pending child runs", async () => {
  const api = new Fake({ phase: "blocked", reason: "workflow_failed" });
  await assert.rejects(api.service().acknowledge(42, "1"));
  await assert.rejects(api.service().acknowledge(43, ""));
  await api.service().acknowledge(42, "");
  assert.equal(api.records.at(-1)?.state.phase, "abandoned");
});

test("paused blocked batches permit explicit manual repair before acknowledgment", async () => {
  const api = new Fake({ phase: "healthy", run: 7, attempt: 1 });
  await assert.rejects(api.service().stop(42, "1"));
  await api.service().stop(42, "");
  await api.service().manual("");
  await assert.rejects(api.service().manual("1"));
});

test("a blocked batch opens one issue rather than notifying on every tick", async () => {
  const api = new Fake({ phase: "blocked", reason: "workflow_failed" });
  await api.service().tick("1");
  await api.service().tick("1");
  assert.equal(api.writes("issues").length, 1);
});
test("missing old ledger statuses cannot restart a previously dispatched batch", async () => {
  const api = new Fake({ phase: "staging_requested" });
  api.records = [];
  await api.service().tick("1");
  assert.equal(api.writes("dispatches").length, 0);
  assert.equal(
    object(api.writes("issues")[0]?.body).title,
    "Release batch 42 blocked",
  );
});
test("a successful healthy window completes one pinned staging-to-production batch", async () => {
  const api = new Fake({ phase: "staging_requested" });
  await api.service().tick("1");
  api.run.status = "in_progress";
  await api
    .service()
    .claim("staging", 42, B, `refs/heads/${branch(B)}`, 7, 1, "1");
  api.run.status = "completed";
  await api.service().tick("1");
  for (let sample = 0; sample < 12; sample++) {
    api.run.path = ".github/workflows/observe-release-batch.yml";
    api.run.status = "in_progress";
    await api
      .service()
      .claim("observe", 42, B, `refs/heads/${branch(B)}`, 7, 1, "1");
    await api.service().observed(42, 7, 1);
    api.run.status = "completed";
    await api.service().tick("1");
    api.now += 10 * 60_000;
    await api.service().tick("1");
  }
  assert.equal(api.records.at(-1)?.state.phase, "production_dispatching");
  api.run.path = ".github/workflows/deploy-production.yml";
  api.run.status = "in_progress";
  await api
    .service()
    .claim("production", 42, B, `refs/heads/${branch(B)}`, 7, 1, "1");
  api.run.status = "completed";
  await api.service().tick("1");
  assert.equal(api.records.at(-1)?.state.phase, "complete");
  assert.equal(api.writes("deploy-production.yml/dispatches").length, 1);
  assert.ok(
    api
      .writes("dispatches")
      .filter((call) => !call.path.includes("release-batches.yml"))
      .every((call) => object(call.body).ref === branch(B)),
  );
});

test("unsafe environment policies stop admission before creating a candidate", async () => {
  const api = new Fake();
  const call = api.call.bind(api);
  api.call = async (method, path, body) => {
    if (path.includes("environments/production/deployment-branch-policies"))
      return {
        total_count: 2,
        branch_policies: [
          { name: "release-candidate/*", type: "branch" },
          { name: "production-release", type: "branch" },
        ],
      };
    return call(method, path, body);
  };
  await assert.rejects(
    api.service().tick("1"),
    /unsafe_environment_branch_policy/u,
  );
  assert.equal(api.writes("git/refs").length, 0);
});
test("a green unrelated or manually dispatched CI run cannot admit a candidate", async () => {
  const api = new Fake();
  const call = api.call.bind(api);
  api.call = async (method, path, body) =>
    path.includes("head_sha=")
      ? {
          workflow_runs: [
            {
              id: 8,
              head_sha: B,
              head_branch: "main",
              event: "workflow_dispatch",
              status: "completed",
              conclusion: "success",
            },
          ],
        }
      : call(method, path, body);
  assert.equal(await api.service().green(B), false);
});
test("a child cannot claim a successful unrelated workflow as its execution", async () => {
  const api = new Fake({ phase: "staging_dispatching" });
  api.run.status = "in_progress";
  api.run.path = ".github/workflows/unrelated.yml";
  await assert.rejects(
    api.service().claim("staging", 42, B, `refs/heads/${branch(B)}`, 7, 1, "1"),
    /run_identity_mismatch/u,
  );
  assert.equal(api.records.at(-1)?.state.phase, "staging_dispatching");
});

test("one observer records the whole health window without scheduled ticks", async () => {
  const api = new Fake({ phase: "observe_running", run: 7, attempt: 1 });
  for (let sample = 0; sample <= 12; sample++) {
    assert.equal(await api.service().sampled(42, 7, 1), sample === 12);
    assert.equal(api.records.at(-1)?.state.phase, "observe_running");
    api.now += sample < 12 ? 10 * 60_000 : 0;
  }
  await api.service().observed(42, 7, 1);
  api.run.status = "completed";
  await api.service().tick("1");
  assert.equal(api.records.at(-1)?.state.phase, "production_dispatching");
});
test("sample gaps reset a continuous observer and other runs cannot contribute", async () => {
  const api = new Fake({ phase: "observe_running", run: 7, attempt: 1 });
  await assert.rejects(
    api.service().sampled(42, 8, 1),
    /observation_claim_denied/u,
  );
  assert.equal(await api.service().sampled(42, 7, 1), false);
  api.now += SAMPLE_GAP_MS + 1;
  assert.equal(await api.service().sampled(42, 7, 1), false);
  assert.equal(api.records.at(-1)?.state.start, api.now);
});
test("a continuously observed run may remain active beyond ninety minutes", async () => {
  const api = new Fake({ phase: "observe_running", run: 7, attempt: 1 });
  api.run.status = "in_progress";
  api.now += SOAK_MS;
  await api.service().tick("1");
  assert.equal(api.records.at(-1)?.state.phase, "observe_running");
});
test("production backup selects the released source even when main has advanced", async () => {
  const api = new Fake();
  assert.equal(await api.service().productionSource(), A);
  assert.equal(api.writes("dispatches").length, 0);
});

test("production completion explicitly wakes admission for the next batch", async () => {
  const api = new Fake({ phase: "production_running", run: 7, attempt: 1 });
  await api.service().tick("1");
  assert.equal(api.records.at(-1)?.state.phase, "complete");
  assert.deepEqual(
    object(api.writes("release-batches.yml/dispatches")[0]?.body),
    { ref: "main", inputs: { operation: "tick" } },
  );
});
test("backup source rejects a successful deployment outside main ancestry", async () => {
  const api = new Fake();
  const call = api.call.bind(api);
  api.call = async (method, path, body) =>
    path.includes("compare/")
      ? { status: "diverged" }
      : call(method, path, body);
  await assert.rejects(
    api.service().productionSource(),
    /production_source_not_main/u,
  );
});
