import "server-only";

export function configuredEnvironmentNames(): readonly string[] {
  return Object.freeze(Object.keys(process.env).sort());
}
