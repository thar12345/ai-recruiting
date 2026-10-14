/**
 * A stand-in for `react`'s `cache` that memoises on its arguments, so a test
 * can observe what one request's memoisation saves. vitest resolves the client
 * React build, where `cache` is a pass-through and every call would read again.
 * `reset` forgets every entry, which a test does before each case in place of
 * the end of a request.
 */
const memos: Map<string, { value: unknown }>[] = [];

export const memoisingReactCache = Object.freeze({
  cache<Arguments extends readonly unknown[], Result>(
    callback: (...arguments_: Arguments) => Result,
  ): (...arguments_: Arguments) => Result {
    const memo = new Map<string, { value: Result }>();
    memos.push(memo);
    return (...arguments_) => {
      const key = JSON.stringify(arguments_);
      const entry = memo.get(key) ?? { value: callback(...arguments_) };
      memo.set(key, entry);
      return entry.value;
    };
  },
  reset(): void {
    for (const memo of memos) memo.clear();
  },
});
