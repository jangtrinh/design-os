/**
 * `cssRules` used to be one regex. On a stretch of text without braces (the inline
 * styles of a long page) it retried from every character, and that one expression
 * was 93% of `ui gate`'s time on a page of 1,600 styled paragraphs. The scanner
 * must return exactly what the regex returned, so the regex stays here as the oracle.
 */
import { describe, expect, it } from "vitest";
import { cssRules } from "../src/core/taste-checks-shared.js";

function oracle(css: string): { selector: string; body: string }[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: (m[1] ?? "").trim(),
    body: (m[2] ?? "").trim(),
  }));
}

describe("cssRules", () => {
  it.each([
    ["a rule", ".a { color: red }"],
    ["an at-rule yields its inner rules", "@media print { .a { color: red } .b{} } .c { top: 0 }"],
    ["keyframe stops", "@keyframes x { 0% { top: 0 } to { top: 1px } }"],
    ["a body with no selector is not a rule", "{ color: red } .a { top: 0 }"],
    ["an unclosed rule", ".a { color: red } .b { top: 0"],
    ["stray braces", "}} .a {{ .b { top: 0 }}} {"],
    ["no braces at all", "color: red; top: 0"],
    ["nothing", ""],
  ])("%s: same pairs as the regex", (_name, css) => {
    expect(cssRules(css)).toEqual(oracle(css));
  });

  it("returns the same pairs as the regex on generated text", () => {
    const alphabet = ["{", "}", "{", "}", "a", " ", "\n", ";", ":"];
    let seed = 7;
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      // The low bits of this generator repeat quickly; take the high ones.
      return Math.floor((seed / 0x80000000) * n);
    };
    let withRules = 0;
    for (let i = 0; i < 20_000; i++) {
      const css = Array.from({ length: next(16) }, () => alphabet[next(alphabet.length)]).join("");
      const want = oracle(css);
      if (want.length > 0) withRules++;
      expect(cssRules(css), JSON.stringify(css)).toEqual(want);
    }
    expect(withRules).toBeGreaterThan(1_000);
  });

  it("reads 2 MB without braces in linear time", () => {
    const css = "font-size:9px;".repeat(150_000);
    const started = performance.now();
    expect(cssRules(css)).toEqual([]);
    // The regex needs about 15 s for a twentieth of this text.
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
