import { describe, expect, it } from "vitest";

import { sendingBodiesMatch } from "../../src/index.ts";

describe("sent campaign body matching", () => {
  it.each([
    ["<p>Hello Ada</p>", "<p>Hello\r\n   Ada</p>"],
    ["<p>Hello Ada</p>", "<p>Hello\u00a0Ada</p>"],
    ["<p>Hi Ada, </p>", "<p>Hi Ada,\u00a0</p>"],
    ["<p>Hello\u00a0Ada</p>", "<p>Hello\r\n   Ada</p>"],
    ["<p>A B</p><p>C</p>", "\n<p>A\t\fB</p><p>C</p>\r\n"],
    [
      '<p>See <a href="https://example.test/a">the role</a>.</p>',
      '<p>See <a href="https://example.test/a">the\r\n role</a>.</p>',
    ],
    [
      "<ul><li>A B</li></ul><p>Closing words</p>",
      "<ul><li>A\r\n B</li></ul><p>Closing\twords</p>",
    ],
    ["Plain text\nwith a line break", "Plain text\nwith a line break"],
  ])("accepts only equivalent copy: %j", (expected, actual) => {
    expect(sendingBodiesMatch(expected, actual)).toBe(true);
    expect(sendingBodiesMatch(actual, expected)).toBe(true);
  });

  it.each([
    ["<ul><li>A B</li></ul>", "<ul><li>A</li><li>B</li></ul>"],
    ["<ul><li>A B</li></ul>", "<p>A B</p>"],
    ["<p>Hello Ada</p>", "<p>HelloAda</p>"],
    ["<p>Hello Ada</p>", "<p>Hello Bea</p>"],
    ["<p>Hello Ada</p>", "<p>Hello<br />Ada</p>"],
    ["<p>Hello</p><p>Ada</p>", "<p>Hello Ada</p>"],
    ["<p>A &amp; B</p>", "<p>A & B</p>"],
    ["<p>Hello&nbsp;Ada</p>", "<p>Hello Ada</p>"],
    ["<p>Hello\u202fAda</p>", "<p>Hello Ada</p>"],
    ["Hello\u00a0Ada", "Hello Ada"],
    ["<p>Hello\u00a0Ada</p>", "<p>HelloAda</p>"],
    [
      '<p><a href="https://example.test/a\u00a0b">role</a></p>',
      '<p><a href="https://example.test/a b">role</a></p>',
    ],
    [
      '<p><a href="https://example.test/a">role</a></p>',
      '<p><a href="https://example.test/b">role</a></p>',
    ],
    [
      '<p><a href="https://example.test/a  b">role</a></p>',
      '<p><a href="https://example.test/a b">role</a></p>',
    ],
    ["<p><pre>A  B</pre></p>", "<p><pre>A B</pre></p>"],
    [
      '<p style="white-space: pre">A  B</p>',
      '<p style="white-space: pre">A B</p>',
    ],
    ["<p>A  B</p><script>x</script>", "<p>A B</p><script>x</script>"],
    ["<p>A < B</p>", "<p>A  < B</p>"],
    ["A\nB", "A B"],
    ["<p>A B</p>", "<p>A\u000bB</p>"],
  ])("preserves meaningful differences: %j", (expected, actual) => {
    expect(sendingBodiesMatch(expected, actual)).toBe(false);
    expect(sendingBodiesMatch(actual, expected)).toBe(false);
  });
});
