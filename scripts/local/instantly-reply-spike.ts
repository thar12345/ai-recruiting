/**
 * TRI-13's owner-run Instantly reply spike. The default is a no-read, no-call
 * preview of the planned steps; provider requests require `--go` and
 * `INSTANTLY_API_KEY`, which is read once here and never printed.
 *
 * `--go` sends real replies to the operator-confirmed recipient: two, or three
 * with `--cross-mailbox`. Nothing is retried automatically and nothing is
 * written to a database. Record the printed report in
 * `docs/plans/triage/reply-spike-evidence.md`.
 */
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  executeReplySpike,
  parseReplySpikeArguments,
  replySpikePlan,
  replySpikeUsage,
  type ReplySpikeDependencies,
  type ReplySpikeReport,
} from "./instantly-reply-spike-core.ts";

export type ReplySpikeCommandDependencies = Readonly<{
  execute: (
    arguments_: Parameters<typeof executeReplySpike>[0],
    dependencies: ReplySpikeDependencies,
  ) => Promise<ReplySpikeReport>;
  fetchApi: ReplySpikeDependencies["fetchApi"];
  loadApiKey: () => string | undefined;
  write: (line: string) => void;
}>;

export async function runReplySpikeCommand(
  arguments_: readonly string[],
  dependencies: ReplySpikeCommandDependencies,
): Promise<number> {
  const parsed = parseReplySpikeArguments(arguments_);
  if (!parsed.ok) {
    dependencies.write(
      JSON.stringify({
        code: "invalid_reply_spike_arguments_no_requests",
        usage: replySpikeUsage,
      }),
    );
    return 2;
  }
  if (!parsed.value.go) {
    dependencies.write(JSON.stringify(replySpikePlan(parsed.value), null, 2));
    return 0;
  }
  const apiKey = dependencies.loadApiKey()?.trim() ?? "";
  if (apiKey === "") {
    dependencies.write(
      JSON.stringify({
        code: "reply_spike_configuration_unavailable_no_requests",
      }),
    );
    return 2;
  }
  const report = await dependencies.execute(parsed.value, {
    apiKey,
    fetchApi: dependencies.fetchApi,
    now: () => new Date(),
    runNonce: randomUUID().slice(0, 8),
    wait: (milliseconds) =>
      new Promise((done) => setTimeout(done, milliseconds)),
  });
  dependencies.write(JSON.stringify(report, null, 2));
  return report.verdict === "pass" ? 0 : 1;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  void runReplySpikeCommand(process.argv.slice(2), {
    execute: executeReplySpike,
    fetchApi: (input, init) => fetch(input, init),
    loadApiKey: () => process.env.INSTANTLY_API_KEY,
    write: (line) => process.stdout.write(`${line}\n`),
  })
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      // A send may already have happened: never rerun without reviewing the
      // mailbox first.
      process.stdout.write(
        '{"code":"reply_spike_failed_review_mailbox_before_rerun"}\n',
      );
      process.exitCode = 3;
    });
}
