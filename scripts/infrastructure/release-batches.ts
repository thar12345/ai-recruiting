import { spawnSync } from "node:child_process";

export const SOAK_MS = 2 * 60 * 60 * 1000;
export const SAMPLE_GAP_MS = 30 * 60 * 1000;
const FRESH_MS = 15 * 60 * 1000;
const MAIN_SCAN_LIMIT = 100;
const TASK = "provena-release-batch";
const ENVIRONMENT = "release-batch";
const SHA = /^[a-f0-9]{40}$/u;
const phases = [
  "staging_requested",
  "staging_dispatching",
  "staging_running",
  "staged",
  "observe_dispatching",
  "observe_running",
  "healthy",
  "production_dispatching",
  "production_running",
  "complete",
  "blocked",
  "abandoned",
] as const;
type Phase = (typeof phases)[number];
export interface State {
  phase: Phase;
  run?: number;
  attempt?: number;
  start?: number;
  sample?: number;
  reason?: string;
}
export interface Batch {
  id: number;
  sha: string;
  previous: string;
  created: number;
  state: State;
  updated: number;
}
export interface Api {
  call(
    method: "GET" | "POST" | "PATCH",
    path: string,
    body?: unknown,
  ): Promise<unknown>;
}
export function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("invalid_object");
  return value as Record<string, unknown>;
}
export function string(value: unknown): string {
  if (typeof value !== "string" || !value) throw new Error("invalid_string");
  return value;
}
export function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    throw new Error("invalid_number");
  return value;
}
export function sha(value: unknown): string {
  const result = string(value);
  if (!SHA.test(result)) throw new Error("invalid_sha");
  return result;
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("invalid_array");
  return value;
}
function time(value: unknown): number {
  const result = Date.parse(string(value));
  if (!Number.isFinite(result)) throw new Error("invalid_timestamp");
  return result;
}
export function enabled(value: string): boolean {
  if (value !== "" && value !== "1")
    throw new Error("invalid_RELEASE_BATCHES_ENABLED");
  return value === "1";
}
export function parseState(value: unknown): State {
  const record = object(JSON.parse(string(value)));
  const phase = phases.find((entry) => entry === record.phase);
  if (
    !phase ||
    Object.keys(record).some(
      (key) =>
        !["phase", "run", "attempt", "start", "sample", "reason"].includes(key),
    )
  )
    throw new Error("invalid_phase");
  const result: State = { phase };
  if (record.run !== undefined) result.run = number(record.run);
  if (record.attempt !== undefined) result.attempt = number(record.attempt);
  if (record.start !== undefined) result.start = number(record.start);
  if (record.sample !== undefined) result.sample = number(record.sample);
  if (record.reason !== undefined) {
    result.reason = string(record.reason);
    if (!/^[a-z_]{1,50}$/u.test(result.reason))
      throw new Error("invalid_reason");
  }
  if (phase.endsWith("_running") || phase === "healthy") {
    if (!result.run || !result.attempt) throw new Error("missing_run_identity");
  }
  return result;
}
export function branch(source: string): string {
  return `release-candidate/${sha(source)}`;
}
export function observationStart(batch: Batch, now: number): number {
  return now - batch.updated > SAMPLE_GAP_MS
    ? now
    : (batch.state.start ?? batch.updated);
}
export function canPromote(batch: Batch, now: number): boolean {
  return (
    batch.state.phase === "healthy" &&
    now >= batch.updated &&
    now - batch.updated <= FRESH_MS &&
    now - (batch.state.start ?? batch.updated) >= SOAK_MS
  );
}
export function schemaWindow(source: string): {
  minimum: number;
  maximum: number;
  floor: number;
} {
  function constant(name: string): number {
    const match = new RegExp(
      `export const ${name}\\s*=\\s*["']?([0-9]{14})["']?(?: as const)?\\s*;`,
      "u",
    ).exec(source);
    return number(Number(match?.[1]));
  }
  const result = {
    minimum: constant("MIN_SCHEMA_REVISION"),
    maximum: constant("MAX_SCHEMA_REVISION"),
    floor: constant("MINIMUM_RUNTIME_SCHEMA_REVISION"),
  };
  if (result.minimum > result.maximum || result.floor > result.maximum)
    throw new Error("invalid_schema_window");
  return result;
}
export function compatible(
  candidate: ReturnType<typeof schemaWindow>,
  serving: ReturnType<typeof schemaWindow>,
): boolean {
  return (
    candidate.floor <= serving.maximum && serving.minimum <= candidate.maximum
  );
}
export function ghApi(): Api {
  return {
    async call(method, path, body) {
      const args = [
        "api",
        "--method",
        method,
        "-H",
        "Accept: application/vnd.github+json",
        path,
      ];
      if (body !== undefined) args.push("--input", "-");
      // gh inherits GH_TOKEN. Neither credentials nor raw API errors enter logs.
      const result = spawnSync("gh", args, {
        encoding: "utf8",
        input: body === undefined ? undefined : JSON.stringify(body),
        maxBuffer: 8 * 1024 * 1024,
        timeout: 60_000,
      });
      if (result.status !== 0) throw new Error("github_api_failed");
      return result.stdout.trim() ? JSON.parse(result.stdout) : null;
    },
  };
}

export class Releases {
  private readonly root: string;
  private readonly api: Api;
  readonly repo: string;
  readonly logUrl: string;
  private readonly now: () => number;
  constructor(
    api: Api,
    repo: string,
    logUrl: string,
    now: () => number = Date.now,
  ) {
    this.api = api;
    this.repo = repo;
    this.logUrl = logUrl;
    this.now = now;
    if (
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(repo) ||
      !new RegExp(
        `^https://github\\.com/${repo}/actions/runs/[0-9]+$`,
        "u",
      ).test(logUrl)
    )
      throw new Error("invalid_repository_context");
    this.root = `repos/${repo}`;
  }
  private call(method: "GET" | "POST" | "PATCH", path: string, body?: unknown) {
    return this.api.call(method, `${this.root}/${path}`, body);
  }
  private async pages(path: string): Promise<unknown[]> {
    const result: unknown[] = [];
    for (let page = 1; page <= 10; page++) {
      const values = array(
        await this.call(
          "GET",
          `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`,
        ),
      );
      result.push(...values);
      if (values.length < 100) return result;
    }
    throw new Error("pagination_limit");
  }
  async batches(): Promise<Batch[]> {
    const deployments = array(
      await this.call(
        "GET",
        `deployments?environment=${ENVIRONMENT}&task=${TASK}&per_page=100`,
      ),
    );
    const batches: Batch[] = [];
    for (const raw of deployments) {
      const deployment = object(raw);
      if (deployment.environment !== ENVIRONMENT || deployment.task !== TASK)
        throw new Error("invalid_batch_namespace");
      const payload = object(deployment.payload);
      if (
        payload.version !== 1 ||
        payload.source !== deployment.sha ||
        Object.keys(payload).sort().join() !== "previous,source,version"
      )
        throw new Error("invalid_batch_payload");
      const statuses = array(
        await this.call(
          "GET",
          `deployments/${number(deployment.id)}/statuses?per_page=1`,
        ),
      );
      const status =
        statuses[0] === undefined ? undefined : object(statuses[0]);
      batches.push({
        id: number(deployment.id),
        sha: sha(deployment.sha),
        previous: sha(payload.previous),
        created: time(deployment.created_at),
        updated: status ? time(status.created_at) : time(deployment.created_at),
        state: status
          ? parseState(status.description)
          : this.now() - time(deployment.created_at) > SAMPLE_GAP_MS
            ? { phase: "blocked", reason: "ledger_state_missing" }
            : { phase: "staging_requested" },
      });
      // Completed deployments have no bearing on older records. A blocked record is deliberately active.
      if (
        status &&
        ["complete", "abandoned"].includes(parseState(status.description).phase)
      )
        break;
    }
    if (batches.length === 100) throw new Error("unfinished_batch_scan_limit");
    return batches;
  }
  async active(): Promise<Batch | undefined> {
    const batches = (await this.batches()).filter(
      (batch) => !["complete", "abandoned"].includes(batch.state.phase),
    );
    if (batches.length > 1) throw new Error("multiple_active_batches");
    return batches[0];
  }
  async status(batch: Batch, state: State): Promise<void> {
    const description = JSON.stringify(state);
    if (description.length > 140) throw new Error("status_too_long");
    await this.call("POST", `deployments/${batch.id}/statuses`, {
      state:
        state.phase === "complete"
          ? "success"
          : state.phase === "abandoned"
            ? "inactive"
            : state.phase === "blocked"
              ? "failure"
              : "in_progress",
      description,
      log_url: this.logUrl,
      auto_inactive: false,
    });
  }
  private async notify(batch: Batch): Promise<void> {
    const title = `Release batch ${batch.id} blocked`;
    const issues = await this.pages("issues?state=open");
    if (issues.some((raw) => object(raw).title === title)) return;
    await this.call("POST", "issues", {
      title,
      body: `Automatic releases are paused at batch ${batch.id}.\n\nCandidate: ${batch.sha}\nReason: ${batch.state.reason ?? "unknown"}\nWorkflow: ${this.logUrl}\n\nInspect and repair the failed deployment before acknowledging this batch in the Release batches workflow. Acknowledgment allows a fresh batch; it does not roll back a database or retry an ambiguous dispatch.`,
    });
  }
  private async block(batch: Batch, reason: string): Promise<void> {
    await this.status(batch, { phase: "blocked", reason });
    await this.notify({ ...batch, state: { phase: "blocked", reason } });
  }
  private async content(path: string, ref: string): Promise<string> {
    const response = object(
      await this.call("GET", `contents/${path}?ref=${encodeURIComponent(ref)}`),
    );
    if (response.encoding !== "base64")
      throw new Error("invalid_file_encoding");
    return Buffer.from(string(response.content), "base64").toString("utf8");
  }
  private async runs(
    workflow: string,
    query: string,
  ): Promise<Record<string, unknown>[]> {
    const response = object(
      await this.call(
        "GET",
        `actions/workflows/${workflow}/runs?per_page=100&${query}`,
      ),
    );
    return array(response.workflow_runs).map(object);
  }
  async green(source: string): Promise<boolean> {
    for (const workflow of ["ci.yml", "database.yml"]) {
      const runs = await this.runs(
        workflow,
        `branch=main&event=push&head_sha=${sha(source)}`,
      );
      const run = runs
        .filter(
          (entry) =>
            entry.head_sha === source &&
            entry.event === "push" &&
            entry.head_branch === "main",
        )
        .sort((a, b) => number(b.id) - number(a.id))[0];
      if (!run || run.status !== "completed" || run.conclusion !== "success")
        return false;
    }
    return true;
  }
  private async ancestor(base: string, head: string): Promise<boolean> {
    if (base === head) return true;
    const comparison = object(
      await this.call("GET", `compare/${sha(base)}...${sha(head)}`),
    );
    return comparison.status === "ahead";
  }
  private async baseline(workflow: string): Promise<string> {
    const run = (await this.runs(workflow, "status=success")).find(
      (entry) =>
        entry.conclusion === "success" &&
        entry.status === "completed" &&
        (entry.head_branch === "main" ||
          entry.head_branch === "production-release" ||
          (typeof entry.head_branch === "string" &&
            entry.head_branch.startsWith("release-candidate/"))),
    );
    if (!run) throw new Error("missing_successful_baseline");
    const source = sha(run.head_sha);
    if (run.head_branch === "production-release") {
      return sha(
        object(
          JSON.parse(
            await this.content(
              "infrastructure/vercel/production-release.json",
              source,
            ),
          ),
        ).releaseSha,
      );
    }
    if (run.head_branch !== "main" && run.head_branch !== branch(source))
      throw new Error("baseline_branch_mismatch");
    return source;
  }
  async productionSource(): Promise<string> {
    const source = await this.baseline("deploy-production.yml");
    const main = sha(
      object(object(await this.call("GET", "git/ref/heads/main")).object).sha,
    );
    if (!(await this.ancestor(source, main)))
      throw new Error("production_source_not_main");
    return source;
  }
  async wake(): Promise<void> {
    // Reconciliation is idempotent and serialized; dispatching it does not retry a deployment.
    await this.call(
      "POST",
      "actions/workflows/release-batches.yml/dispatches",
      {
        ref: "main",
        inputs: { operation: "tick" },
      },
    );
  }
  async policy(): Promise<void> {
    for (const environment of ["staging", "production"]) {
      const config = object(
        await this.call("GET", `environments/${environment}`),
      );
      const policy = object(config.deployment_branch_policy);
      if (
        policy.custom_branch_policies !== true ||
        policy.protected_branches !== false
      )
        throw new Error("custom_environment_policy_required");
      const response = object(
        await this.call(
          "GET",
          `environments/${environment}/deployment-branch-policies?per_page=100`,
        ),
      );
      const policies = array(response.branch_policies).map(object);
      const expected =
        environment === "staging"
          ? ["main", "release-candidate/*"]
          : ["release-candidate/*"];
      if (
        response.total_count !== policies.length ||
        policies.some((entry) => entry.type !== "branch") ||
        policies
          .map((entry) => string(entry.name))
          .sort()
          .join() !== expected.sort().join()
      )
        throw new Error("unsafe_environment_branch_policy");
    }
  }
  private async assertCandidate(batch: Batch): Promise<void> {
    await this.policy();
    const ref = object(
      await this.call("GET", `git/ref/heads/${branch(batch.sha)}`),
    );
    if (object(ref.object).sha !== batch.sha)
      throw new Error("candidate_branch_moved");
    if ((await this.baseline("deploy-production.yml")) !== batch.previous)
      throw new Error("production_baseline_changed");
    const main = sha(
      object(object(await this.call("GET", "git/ref/heads/main")).object).sha,
    );
    if (
      !(await this.ancestor(batch.sha, main)) ||
      !(await this.green(batch.sha))
    )
      throw new Error("candidate_not_green_main");
  }
  private async dispatch(
    batch: Batch,
    kind: "staging" | "observe" | "production",
    start?: number,
  ): Promise<void> {
    try {
      await this.assertCandidate(batch);
    } catch {
      await this.block(batch, "candidate_validation_failed");
      return;
    }
    await this.status(batch, {
      phase: `${kind}_dispatching`,
      ...(start === undefined ? {} : { start }),
      ...(kind === "production" || kind === "observe"
        ? { sample: batch.updated }
        : {}),
    });
    // Intent is durable before the non-idempotent dispatch. An uncertain response is never retried.
    await this.call(
      "POST",
      `actions/workflows/${kind === "observe" ? "observe-release-batch.yml" : `deploy-${kind}.yml`}/dispatches`,
      { ref: branch(batch.sha), inputs: { release_batch: String(batch.id) } },
    );
  }
  private async run(batch: Batch): Promise<Record<string, unknown>> {
    const run = object(
      await this.call("GET", `actions/runs/${number(batch.state.run)}`),
    );
    const kind =
      batch.state.phase === "healthy" ||
      batch.state.phase.startsWith("observe_")
        ? "observe"
        : batch.state.phase.startsWith("production_")
          ? "production"
          : "staging";
    const expectedPath = `.github/workflows/${kind === "observe" ? "observe-release-batch" : `deploy-${kind}`}.yml`;
    if (
      run.path !== expectedPath ||
      run.head_sha !== batch.sha ||
      run.head_branch !== branch(batch.sha) ||
      run.event !== "workflow_dispatch" ||
      run.run_attempt !== batch.state.attempt
    )
      throw new Error("run_identity_mismatch");
    return run;
  }
  async manual(gate: string): Promise<void> {
    const batch = await this.active();
    if (batch && (batch.state.phase !== "blocked" || enabled(gate)))
      throw new Error("manual_release_blocked_by_batch");
  }
  async stop(id: number, gate: string): Promise<void> {
    if (enabled(gate)) throw new Error("pause_before_stopping");
    const batch = await this.active();
    if (!batch || batch.id !== id) throw new Error("stop_denied");
    await this.block(batch, "operator_stopped");
  }
  async claim(
    kind: "staging" | "observe" | "production",
    id: number,
    source: string,
    ref: string,
    run: number,
    attempt: number,
    gate: string,
  ): Promise<void> {
    if (!enabled(gate)) throw new Error("release_batches_paused");
    const batch = await this.active();
    if (
      !batch ||
      batch.id !== id ||
      batch.sha !== sha(source) ||
      ref !== `refs/heads/${branch(source)}` ||
      batch.state.phase !== `${kind}_dispatching`
    )
      throw new Error("batch_claim_denied");
    if (attempt !== 1) throw new Error("batch_rerun_denied");
    await this.assertCandidate(batch);
    if (kind === "production") {
      const start = batch.state.start;
      if (
        !start ||
        this.now() - start < SOAK_MS ||
        this.now() - (batch.state.sample ?? 0) > FRESH_MS
      )
        throw new Error("production_soak_denied");
    }
    if (!this.logUrl.endsWith(`/runs/${run}`))
      throw new Error("claim_log_identity_mismatch");
    const claimant = await this.run({
      ...batch,
      state: { phase: `${kind}_running`, run, attempt },
    });
    if (claimant.status !== "in_progress")
      throw new Error("claim_run_not_running");
    await this.status(batch, {
      phase: `${kind}_running`,
      run,
      attempt,
      ...(batch.state.start === undefined ? {} : { start: batch.state.start }),
      ...(kind === "observe" && batch.state.sample !== undefined
        ? { sample: batch.state.sample }
        : {}),
    });
  }
  async sampled(id: number, run: number, attempt: number): Promise<boolean> {
    const batch = await this.active();
    if (
      !batch ||
      batch.id !== id ||
      batch.state.phase !== "observe_running" ||
      batch.state.run !== run ||
      batch.state.attempt !== attempt
    )
      throw new Error("observation_claim_denied");
    const now = this.now();
    const continuous =
      batch.state.sample !== undefined &&
      now >= batch.state.sample &&
      now - batch.state.sample <= SAMPLE_GAP_MS;
    const start = continuous ? (batch.state.start ?? now) : now;
    await this.status(batch, {
      phase: "observe_running",
      run,
      attempt,
      start,
      sample: now,
    });
    return now - start >= SOAK_MS;
  }
  async observed(id: number, run: number, attempt: number): Promise<void> {
    const batch = await this.active();
    if (
      !batch ||
      batch.id !== id ||
      batch.state.phase !== "observe_running" ||
      batch.state.run !== run ||
      batch.state.attempt !== attempt
    )
      throw new Error("observation_claim_denied");
    const now = this.now();
    const start =
      batch.state.sample !== undefined &&
      now - batch.state.sample <= SAMPLE_GAP_MS
        ? batch.state.start
        : now;
    await this.status(batch, {
      phase: "healthy",
      run,
      attempt,
      ...(start === undefined ? {} : { start }),
    });
  }
  async acknowledge(id: number, gate: string): Promise<void> {
    if (enabled(gate)) throw new Error("pause_before_acknowledging");
    const batch = await this.active();
    if (!batch || batch.id !== id || batch.state.phase !== "blocked")
      throw new Error("acknowledgment_denied");
    // Do not acknowledge while a delayed dispatch could still be running.
    for (const workflow of [
      "deploy-staging.yml",
      "observe-release-batch.yml",
      "deploy-production.yml",
    ]) {
      const runs = await this.runs(
        workflow,
        `branch=${encodeURIComponent(branch(batch.sha))}&event=workflow_dispatch`,
      );
      if (runs.some((run) => run.status !== "completed"))
        throw new Error("batch_run_still_pending");
    }
    await this.status(batch, { phase: "abandoned" });
  }
  private async *mainHistory(): AsyncGenerator<string> {
    let source = sha(
      object(object(await this.call("GET", "git/ref/heads/main")).object).sha,
    );
    // A large merge can fill a regular commit listing with topic-branch history.
    for (let depth = 1; depth <= MAIN_SCAN_LIMIT; depth++) {
      yield source;
      if (depth === MAIN_SCAN_LIMIT) return;
      const commit = object(await this.call("GET", `git/commits/${source}`));
      if (sha(commit.sha) !== source) throw new Error("main_commit_mismatch");
      const [firstParent] = array(commit.parents);
      if (firstParent === undefined) return;
      source = sha(object(firstParent).sha);
    }
  }
  async tick(gate: string): Promise<void> {
    if (!enabled(gate)) return;
    const batch = await this.active();
    if (!batch) {
      await this.policy();
      const previous = await this.baseline("deploy-production.yml");
      const staging = await this.baseline("deploy-staging.yml");
      for await (const source of this.mainHistory()) {
        if (source === previous) return;
        if (!(await this.green(source))) continue;
        if (
          !(await this.ancestor(previous, source)) ||
          !(await this.ancestor(staging, source))
        )
          throw new Error("candidate_would_roll_back");
        // Old main commits cannot become candidates before the automation exists.
        await this.content(
          ".github/workflows/observe-release-batch.yml",
          source,
        );
        const target = schemaWindow(
          await this.content(
            "packages/database/src/schema-compatibility.ts",
            source,
          ),
        );
        const prod = schemaWindow(
          await this.content(
            "packages/database/src/schema-compatibility.ts",
            previous,
          ),
        );
        const stage = schemaWindow(
          await this.content(
            "packages/database/src/schema-compatibility.ts",
            staging,
          ),
        );
        const refs = array(
          await this.call("GET", `git/matching-refs/heads/${branch(source)}`),
        );
        if (refs.length === 0)
          await this.call("POST", "git/refs", {
            ref: `refs/heads/${branch(source)}`,
            sha: source,
          });
        else if (
          refs.length !== 1 ||
          object(object(refs[0]).object).sha !== source
        )
          throw new Error("candidate_branch_moved");
        const deployment = object(
          await this.call("POST", "deployments", {
            ref: source,
            task: TASK,
            environment: ENVIRONMENT,
            auto_merge: false,
            required_contexts: [],
            production_environment: false,
            payload: { version: 1, source, previous },
          }),
        );
        const created: Batch = {
          id: number(deployment.id),
          sha: source,
          previous,
          created: time(deployment.created_at),
          updated: time(deployment.created_at),
          state: { phase: "staging_requested" },
        };
        if (!compatible(target, prod) || !compatible(target, stage)) {
          await this.block(created, "maintenance_required");
          return;
        }
        await this.status(created, { phase: "staging_requested" });
        await this.dispatch(created, "staging");
        return;
      }
      throw new Error("no_green_candidate_in_scan");
    }
    if (batch.state.phase === "blocked") {
      await this.notify(batch);
      return;
    }
    if (batch.state.phase.endsWith("_dispatching")) {
      if (this.now() - batch.updated > SAMPLE_GAP_MS)
        await this.block(batch, "dispatch_not_claimed");
      return;
    }
    if (batch.state.phase === "staging_requested") {
      await this.dispatch(batch, "staging");
      return;
    }
    if (batch.state.phase === "staged") {
      await this.dispatch(batch, "observe");
      return;
    }
    const run = await this.run(batch);
    if (run.status !== "completed") {
      if (
        this.now() - batch.updated >
        (batch.state.phase === "observe_running" ? 160 : 90) * 60 * 1000
      )
        await this.block(batch, "workflow_timed_out");
      return;
    }
    if (run.conclusion !== "success") {
      await this.block(batch, "workflow_failed");
      return;
    }
    if (batch.state.phase === "staging_running") {
      await this.status(batch, { phase: "staged" });
      await this.dispatch(batch, "observe");
      return;
    }
    if (batch.state.phase === "production_running") {
      await this.status(batch, { phase: "complete" });
      await this.wake();
      return;
    }
    if (batch.state.phase === "observe_running") {
      await this.block(batch, "missing_observation");
      return;
    }
    if (batch.state.phase === "healthy") {
      if (canPromote(batch, this.now())) {
        // Promotion is dispatched in this tick so the fresh sample cannot expire in a request queue.
        await this.dispatch(
          batch,
          "production",
          batch.state.start ?? batch.updated,
        );
      } else if (this.now() - batch.updated >= 10 * 60 * 1000) {
        await this.dispatch(
          batch,
          "observe",
          observationStart(batch, this.now()),
        );
      }
    }
  }
}
