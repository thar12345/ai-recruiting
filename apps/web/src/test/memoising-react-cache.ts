type Node<Result> = {
  readonly children: Map<unknown, Node<Result>>;
  entry: { readonly value: Result } | null;
};

const resets: (() => void)[] = [];

/**
 * A stand-in for `react`'s `cache` that memoises like it does, so a test can
 * observe what one request's memoisation saves: one nested lookup per
 * argument by identity, so `null` and `undefined`, two equal objects, and
 * calls with a different number of arguments are all different entries.
 * vitest resolves the client React build, where `cache` is a pass-through and
 * every call would read again. `reset` forgets every entry, which a test does
 * before each case in place of the end of a request.
 */
export const memoisingReactCache = Object.freeze({
  cache<Arguments extends readonly unknown[], Result>(
    callback: (...arguments_: Arguments) => Result,
  ): (...arguments_: Arguments) => Result {
    const createRoot = (): Node<Result> => ({
      children: new Map(),
      entry: null,
    });
    let root = createRoot();
    resets.push(() => {
      root = createRoot();
    });
    return (...arguments_) => {
      let node = root;
      for (const argument of arguments_) {
        const next = node.children.get(argument) ?? createRoot();
        node.children.set(argument, next);
        node = next;
      }
      node.entry ??= { value: callback(...arguments_) };
      return node.entry.value;
    };
  },
  reset(): void {
    for (const reset of resets) reset();
  },
});
