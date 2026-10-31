import { beforeEach, describe, expect, it } from "vitest";

import { composerFocus } from "./sourcing-composer-focus";

describe("composerFocus", () => {
  beforeEach(() => {
    composerFocus.cancel();
    composerFocus.resetHonoured();
  });

  it("gives a request for the next chat to a chat that renders after it", () => {
    const onPage = composerFocus.enter();
    composerFocus.request();
    const next = composerFocus.enter();

    expect(composerFocus.consume(onPage)).toBe(false);
    expect(composerFocus.consume(next)).toBe(true);
    expect(composerFocus.consume(next)).toBe(false);
  });

  it("gives a chat's own request to that chat first and to a later chat if it is gone", () => {
    const sender = composerFocus.enter();
    const bystander = composerFocus.enter();
    composerFocus.request(sender);

    expect(composerFocus.consume(bystander)).toBe(false);
    expect(composerFocus.consume(sender)).toBe(true);

    composerFocus.request(sender);
    const remounted = composerFocus.enter();
    expect(composerFocus.consume(remounted)).toBe(true);
  });

  it("drops a request that was cancelled", () => {
    composerFocus.request();
    composerFocus.cancel();

    expect(composerFocus.consume(composerFocus.enter())).toBe(false);
  });

  it("tells the drawer, once, that a request was honoured since it opened", () => {
    composerFocus.request();
    composerFocus.consume(composerFocus.enter());

    expect(composerFocus.takeHonoured()).toBe(true);
    expect(composerFocus.takeHonoured()).toBe(false);

    composerFocus.request();
    composerFocus.consume(composerFocus.enter());
    composerFocus.resetHonoured();
    expect(composerFocus.takeHonoured()).toBe(false);
  });
});
