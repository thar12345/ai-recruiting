import { vi, type Mock } from "vitest";

const nonMethods = new Set([
  "then",
  "toJSON",
  "asymmetricMatch",
  "$$typeof",
  "nodeType",
  "constructor",
  "@@__IMMUTABLE_ITERABLE__@@",
  "@@__IMMUTABLE_RECORD__@@",
]);

/** A port fake whose every method is a lazily created `vi.fn()`, so a test can
 * prove that nothing at all was called without naming the port's methods. */
export function recordingPort<T extends object>(): T &
  Readonly<{ calledMethods: () => readonly string[] }> {
  const methods = new Map<PropertyKey, Mock>();
  return new Proxy({} as T & { calledMethods: () => readonly string[] }, {
    get(_target, property) {
      if (property === "calledMethods")
        return () =>
          [...methods.entries()]
            .filter(([, method]) => method.mock.calls.length > 0)
            .map(([name]) => String(name));
      // Matchers and formatters probe these; a port never has them.
      if (typeof property === "symbol" || nonMethods.has(property))
        return undefined;
      let method = methods.get(property);
      if (method === undefined) {
        method = vi.fn();
        methods.set(property, method);
      }
      return method;
    },
  });
}
