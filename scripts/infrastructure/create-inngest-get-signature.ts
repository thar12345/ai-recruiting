import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const failureMessage = "Unable to create the Inngest request signature.";

export function createInngestGetSignature(
  signingKey: string,
  timestampSeconds: number,
): string {
  const secret = signingKey.replace(/^signkey-[\w]+-/u, "");
  if (
    secret.length === 0 ||
    secret === signingKey ||
    !Number.isSafeInteger(timestampSeconds) ||
    timestampSeconds <= 0
  ) {
    throw new Error(failureMessage);
  }

  const timestamp = timestampSeconds.toString();
  const signature = createHmac("sha256", secret)
    .update(timestamp)
    .digest("hex");
  return `t=${timestamp}&s=${signature}`;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  try {
    if (process.argv.length !== 2) throw new Error(failureMessage);
    const signingKey = readFileSync(0, "utf8");
    console.log(
      createInngestGetSignature(signingKey, Math.round(Date.now() / 1_000)),
    );
  } catch {
    console.error(failureMessage);
    process.exitCode = 1;
  }
}
