import { Releases, ghApi, number, sha } from "./release-batches.ts";
import { runObservation } from "./observe-release-window.ts";

const [command, repo, logUrl, ...args] = process.argv.slice(2);
async function main(): Promise<void> {
  if (!repo || !logUrl) throw new Error("missing_repository_context");
  const releases = new Releases(ghApi(), repo, logUrl);
  if (command === "production-source")
    process.stdout.write("sha=" + (await releases.productionSource()) + "\n");
  else if (command === "observe")
    await runObservation(
      releases,
      number(Number(args[0])),
      number(Number(args[1])),
      number(Number(args[2])),
    );
  else if (command === "wake") await releases.wake();
  else if (command === "policy") await releases.policy();
  else if (command === "tick") await releases.tick(args[0] ?? "");
  else if (command === "manual") await releases.manual(args[0] ?? "");
  else if (command === "stop")
    await releases.stop(number(Number(args[0])), args[1] ?? "");
  else if (command === "acknowledge")
    await releases.acknowledge(number(Number(args[0])), args[1] ?? "");
  else if (command === "observed")
    await releases.observed(
      number(Number(args[0])),
      number(Number(args[1])),
      number(Number(args[2])),
    );
  else if (command === "claim") {
    const [kind, id, source, ref, run, attempt, gate] = args;
    if (
      (kind !== "staging" && kind !== "observe" && kind !== "production") ||
      !ref
    )
      throw new Error("invalid_claim_arguments");
    await releases.claim(
      kind,
      number(Number(id)),
      sha(source),
      ref,
      number(Number(run)),
      number(Number(attempt)),
      gate ?? "",
    );
  } else throw new Error("invalid_command");
}
main().catch((error: unknown) => {
  // API and provider response bodies must never be reflected into an Actions log.
  const reason =
    error instanceof Error && /^[a-zA-Z_]+$/u.test(error.message)
      ? error.message
      : "release_batch_failed";
  process.stderr.write(`Release batch: ${reason}\n`);
  process.exitCode = 1;
});
