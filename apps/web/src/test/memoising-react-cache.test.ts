import { beforeEach, describe, expect, it, vi } from "vitest";

import { memoisingReactCache } from "./memoising-react-cache";

describe("memoisingReactCache", () => {
  beforeEach(() => memoisingReactCache.reset());

  it("shares a call by argument identity and tells apart null, undefined, objects and argument counts", () => {
    const callback = vi.fn<(...arguments_: readonly unknown[]) => object>(
      () => ({}),
    );
    const cached = memoisingReactCache.cache(callback);
    const object = { id: 1 };

    expect(cached("role", null)).toBe(cached("role", null));
    expect(cached("role", object)).toBe(cached("role", object));
    expect(callback).toHaveBeenCalledTimes(2);

    cached("role", undefined);
    cached("role");
    cached("role", { id: 1 });
    expect(callback).toHaveBeenCalledTimes(5);
  });

  it("forgets every entry on reset", () => {
    const callback = vi.fn<(value: string) => object>(() => ({}));
    const cached = memoisingReactCache.cache(callback);
    cached("role");
    memoisingReactCache.reset();
    cached("role");
    expect(callback).toHaveBeenCalledTimes(2);
  });
});
