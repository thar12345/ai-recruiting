import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import {
  readEnvironment,
  type ProductionSendingAuthorityInput,
} from "./production-sending-authority.js";
import { loadSendingReleaseAuthorityRuntimeConfig } from "./sending-release-authority.js";
import { readScopedSendingWorkspace } from "./scoped-sending-empty-campaign-proof.js";

const failure = "Production sending credential verification failed.";

function parseExpectedWorkspace(raw: string): string {
  const value: unknown = JSON.parse(raw);
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    !Object.hasOwn(value, "providerWorkspaceKey")
  )
    throw new Error(failure);
  const workspace: unknown = Reflect.get(value, "providerWorkspaceKey");
  if (
    typeof workspace !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      workspace,
    )
  )
    throw new Error(failure);
  return workspace;
}

export type ProductionSendingCredentialReceipt = Readonly<{
  schemaVersion: 1;
  providerWorkspaceKey: string;
  providerCredentialDigest: string;
  observedAt: string;
}>;

/** Identity evidence only; this neither records capabilities nor grants sending. */
export async function runProductionSendingCredentialVerification(
  input: ProductionSendingAuthorityInput,
  dependencies: Readonly<{
    writeReceipt: (
      receipt: ProductionSendingCredentialReceipt,
    ) => Promise<void>;
    loadConfig?: () => void;
    fetchApi?: typeof fetch;
    now?: () => Date;
    stdout?: (value: string) => void;
    stderr?: (value: string) => void;
  }>,
): Promise<number> {
  let stage:
    | "request-validation"
    | "credential-presence"
    | "runtime-config"
    | "provider-workspace"
    | "binding-output"
    | "receipt-output" = "request-validation";
  try {
    if (
      input.operation !== "verify-credential" ||
      input.requestJson === undefined ||
      Buffer.byteLength(input.requestJson, "utf8") > 16_384
    )
      throw new Error(failure);
    const expectedWorkspace = parseExpectedWorkspace(input.requestJson);
    stage = "credential-presence";
    const apiKey = input.instantlyApiKey?.trim();
    if (apiKey === undefined || apiKey === "") throw new Error(failure);
    stage = "runtime-config";
    (
      dependencies.loadConfig ??
      (() => loadSendingReleaseAuthorityRuntimeConfig("production"))
    )();
    stage = "provider-workspace";
    const workspace = await readScopedSendingWorkspace(
      apiKey,
      dependencies.fetchApi ?? fetch,
    );
    if (workspace !== expectedWorkspace) throw new Error(failure);
    stage = "binding-output";
    await dependencies.writeReceipt({
      schemaVersion: 1,
      providerWorkspaceKey: workspace,
      providerCredentialDigest: `sha256:${createHash("sha256").update(apiKey).digest("hex")}`,
      observedAt: (dependencies.now?.() ?? new Date()).toISOString(),
    });
    stage = "receipt-output";
    (dependencies.stdout ?? ((value) => process.stdout.write(value)))(
      '{"operation":"verify-credential","outcome":"verified"}\n',
    );
    return 0;
  } catch {
    (dependencies.stderr ?? ((value) => process.stderr.write(value)))(
      `${failure} stage=${stage}\n`,
    );
    return 1;
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const destination = process.argv[2];
  if (
    process.argv.length !== 3 ||
    destination === undefined ||
    destination === ""
  ) {
    process.stderr.write(`${failure} stage=output-path\n`);
    process.exitCode = 1;
  } else {
    const environment = readEnvironment();
    void runProductionSendingCredentialVerification(
      {
        operation: environment.PROVENA_SENDING_AUTHORITY_OPERATION,
        requestJson: environment.PROVENA_SENDING_AUTHORITY_REQUEST,
        instantlyApiKey: environment.INSTANTLY_API_KEY,
      },
      {
        writeReceipt: async (receipt) => {
          await writeFile(destination, `${JSON.stringify(receipt)}\n`, {
            encoding: "utf8",
            flag: "wx",
            mode: 0o600,
          });
        },
      },
    ).then((code) => {
      process.exitCode = code;
    });
  }
}
