import { requireAvailableLocalPorts } from "../local/verify-workflow-runtime.js";

const failureMessage = "Provider-free test ports are already in use.";

export async function runProviderFreePortPreflight(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error(failureMessage);
    return 2;
  }
  try {
    await requireAvailableLocalPorts([3_001, 3_102, 3_120, 8_288]);
    return 0;
  } catch {
    console.error(failureMessage);
    return 1;
  }
}

void runProviderFreePortPreflight(process.argv.slice(2)).then((exitCode) => {
  process.exitCode = exitCode;
});
