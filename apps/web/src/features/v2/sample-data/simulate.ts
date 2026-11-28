const simulatedLatencyMs = 600;

/**
 * Stands in for a backend call on the /v2 sample-data screens. It resolves
 * with `result` after a short delay, or rejects when `fail` is set, so screens
 * can show their pending and error states without calling anything.
 */
export function simulateSampleRequest<T>(
  result: T,
  options: { fail?: boolean } = {},
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    setTimeout(() => {
      if (options.fail === true) {
        reject(new Error("Simulated sample request failure"));
        return;
      }
      resolve(result);
    }, simulatedLatencyMs);
  });
}
