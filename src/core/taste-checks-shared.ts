/**
 * Shared helpers for the deterministic taste-check modules
 * (taste-checks.ts, taste-checks-motion.ts, taste-checks-consistency.ts).
 * Pure string utilities — no fs, no DOM.
 */

import { lineOf as fastLineOf } from "./line-index.js";

/** Return 1-based line number for a match at UTF-16 code-unit offset `idx`. */
export function lineOf(html: string, idx: number): number {
  return fastLineOf(html, idx);
}

/**
 * Replace each HTML comment with an equal-length run of spaces so byte offsets
 * (and line numbers) stay correct after stripping. Commented-out markup must
 * never trip a heuristic check. One definition for every linter family —
 * a11y-lint gained the third consumer, which is the extract-the-helper line.
 */
export function stripCommentsPreservingOffsets(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, (match) => " ".repeat(match.length));
}

/** Blank to spaces, length- AND newline-preserving — offsets and line numbers stay valid. */
export function blankPreservingNewlines(m: string): string {
  return m.replace(/[^\n]/g, " ");
}

/**
 * The dead-markup mask: script regions and HTML comments blanked, offsets
 * preserved. A tag inside a script string or a comment is not live markup;
 * pre/code content is NOT blanked here — the HTML parser treats elements
 * inside <pre> as real, so checks that judge live elements must see them.
 * Shared by checker/repair pairs so both sides read one world.
 */
export function blankDeadMarkup(html: string): string {
  return stripCommentsPreservingOffsets(
    html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, blankPreservingNewlines),
  );
}

/**
 * `<template>` content blanked, offsets preserved. A template is inert: its nodes are not in
 * the document until a script clones them, so a `<meta>`, `<link>`, `<nav>` or `<a>` inside
 * one must neither satisfy nor trip a check that judges the page as loaded.
 */
export function blankTemplateContent(html: string): string {
  return html.replace(/<template\b[\s\S]*?<\/template\s*>/gi, blankPreservingNewlines);
}

/**
 * Extract the text inside `<style>…</style>` blocks plus all `style="…"`
 * inline attribute values — i.e. everywhere a CSS declaration can live.
 * Used by checks that must not match CSS-like substrings in body copy.
 */
export function cssRegions(html: string): string {
  const parts: string[] = [];
  const styleBlock = /<style[^>]*>([\s\S]*?)<\/style>/gi;
  let m: RegExpExecArray | null;
  while ((m = styleBlock.exec(html)) !== null) parts.push(m[1] ?? "");
  const inline = /style\s*=\s*["']([^"']*)["']/gi;
  while ((m = inline.exec(html)) !== null) parts.push(m[1] ?? "");
  return parts.join("\n");
}

/** One flat `selector { body }` pair from CSS text. */
export interface CssRule {
  selector: string;
  body: string;
}

/**
 * Flat rule pairs from CSS text. Because a body never crosses a brace, nested
 * at-rules (`@media`) yield their INNER rules rather
 * than the wrapper; `@keyframes` stops (`0% { … }`) also surface as rules whose
 * "selector" is the stop — the caller filters selectors it does not care about.
 * A heuristic, not a CSS parser. Rules are returned in source order; selector
 * and body are trimmed. Empty bodies are kept (harmless).
 *
 * Reads the text once, from brace to brace. The regex `([^{}]+)\{([^{}]*)\}` gives
 * the same pairs but retries from every character of a stretch without braces, so
 * the inline styles of a long page cost it quadratic time.
 */
export function cssRules(css: string): CssRule[] {
  const out: CssRule[] = [];
  let start = 0;
  let open = nextBrace(css, 0);
  while (open !== -1) {
    const close = css[open] === "{" && open > start ? nextBrace(css, open + 1) : -1;
    if (close !== -1 && css[close] === "}") {
      out.push({ selector: css.slice(start, open).trim(), body: css.slice(open + 1, close).trim() });
      start = close + 1;
      open = nextBrace(css, start);
    } else {
      start = open + 1;
      open = close === -1 ? nextBrace(css, start) : close;
    }
  }
  return out;
}

/** Index of the first `{` or `}` at or after `from`, or -1. */
function nextBrace(css: string, from: number): number {
  for (let i = from; i < css.length; i++) {
    const code = css.charCodeAt(i);
    if (code === 123 || code === 125) return i;
  }
  return -1;
}

/**
 * True when the SUBJECT (rightmost compound) of any comma-separated selector is a
 * root element — `html`/`body` (with optional class/attr/pseudo, but not
 * `.body-text`) or `:root`.
 *
 * The subject is what a rule actually styles, so `html.js .ln { … }` targets
 * `.ln`, NOT the root. Matching anywhere in the selector instead reads every
 * `html…`/`body…`-prefixed DESCENDANT rule — `body.dark .card` is the common one —
 * as a root rule.
 *
 * Lives here so a regex-based check that needs the answer shares one implementation
 * (today `root-overflow-x-hidden` in layout-checks-viewport). mode-invisible-surface
 * no longer scans selectors for roots: it reads the parsed document, where `html`,
 * `body` and `:root` are matched by the shared cascade like any other selector.
 *
 * Known limit: a root wrapped in a functional pseudo — `:is(body)`, `:where(html)`
 * — is not recognised. Rare enough to accept; stated so the next reader does not
 * mistake it for an oversight.
 */
export function selectorSubjectIsRoot(selector: string): boolean {
  return selector.split(",").some((part) => {
    const compounds = part.trim().split(/[\s>+~]+/);
    const subject = compounds[compounds.length - 1] ?? "";
    return /^(?:html|body)(?![\w-])/i.test(subject) || /^:root(?![\w-])/i.test(subject);
  });
}
