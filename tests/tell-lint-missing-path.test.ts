/**
 * `ui tell-lint` on a path that does not exist scanned nothing and exited 0, so a
 * typo in a CI script read as a clean page. The command's own help has always
 * listed FILE_NOT_FOUND for this case.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "../src/core/cli-args.js";
import { runTellLint } from "../src/commands/tell-lint.js";
import { resolveTargets } from "../src/core/lint-target.js";

const CLEAN = "<!doctype html><html lang=\"en\"><head><title>t</title></head><body><p>Hello</p></body></html>";
let dir = "";

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "tell-missing-"));
  writeFileSync(join(dir, "ok.html"), CLEAN);
  mkdirSync(join(dir, "empty"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The dispatcher moves the first word after a leaf command into positionals; do the same here. */
const run = (...argv: string[]) => {
  const parsed = parseArgs(["tell-lint", ...argv]);
  if (parsed.subcommand !== undefined) parsed.positionals.unshift(parsed.subcommand);
  return runTellLint(parsed, dir);
};

describe("tell-lint: a named path that does not exist", () => {
  it("fails with FILE_NOT_FOUND when nothing else was named", async () => {
    const r = await run("nope.html", "--json");
    expect(r.exitCode).toBe(1);
    const env = JSON.parse(r.stdout ?? "") as { ok: boolean; error: { code: string; message: string } };
    expect(env.ok).toBe(false);
    expect(env.error.code).toBe("FILE_NOT_FOUND");
    expect(env.error.message).toContain("nope.html");
  });

  it("treats a glob whose folder does not exist the same way", async () => {
    const r = await run("no-such-dir/*.html", "--json");
    expect(r.exitCode).toBe(1);
    expect(r.stdout).toContain("FILE_NOT_FOUND");
  });

  it("says so in text mode too", async () => {
    const r = await run("nope.html");
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain("nope.html");
  });

  it("still reports the pages it could read, and exits 1", async () => {
    const r = await run("ok.html", "nope.html", "--json");
    expect(r.exitCode).toBe(1);
    const env = JSON.parse(r.stdout ?? "") as {
      ok: boolean;
      data: { files: { file: string }[]; skipped: { path: string }[]; errorCount: number };
    };
    expect(env.ok).toBe(true);
    expect(env.data.files).toHaveLength(1);
    expect(env.data.errorCount).toBe(0);
    expect(env.data.skipped.map((s) => s.path)).toContain("nope.html");
  });

  it("names the missing path in text mode next to the pages it could read", async () => {
    const r = await run("ok.html", "nope.html");
    expect(r.exitCode).toBe(1);
    expect(r.stdout).toContain("not found: 'nope.html'");
  });

  it("does not read a glob that matches no file as clean", async () => {
    const alone = await run("*.htlm", "--json");
    expect(alone.exitCode).toBe(1);
    expect(alone.stdout).toContain("FILE_NOT_FOUND");
    const mixed = await run("ok.html", "*.htlm");
    expect(mixed.exitCode).toBe(1);
    expect(mixed.stdout).toContain("not found: '*.htlm'");
    expect((await run("*.html", "--json")).exitCode).toBe(0);
  });

  it("does not call a glob missing when its only match lies deeper than the walk goes", async () => {
    const form = join(dir, "deep/apps/web/src/features/settings/parts/form");
    mkdirSync(form, { recursive: true });
    writeFileSync(join(form, "field.html"), CLEAN);
    const r = await run("deep/**/*.html");
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain("could not check: 'deep/**/*.html'");
    expect((await run("deep/apps/**/*.html", "--json")).stdout).toContain("field.html");
  });

  it("still catches a mistyped glob at the root of a deep project", async () => {
    mkdirSync(join(dir, "deep/a/b/c/d/e/f/g"), { recursive: true });
    const r = await run("*.htlm");
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain("*.htlm");
  });

  it("does not call a glob missing after the walk ran out of its entry budget", () => {
    const crowded = (): string[] => Array.from({ length: 5_000 }, (_, i) => `f${i}`);
    const r = resolveTargets(["**/*.html"], dir, { readDir: crowded });
    expect(r.truncated).toBe(true);
    expect(r.missing).toEqual([]);
    expect(r.unchecked).toEqual(["**/*.html"]);
  });

  it("names the missing path when the only other target has nothing to lint", async () => {
    const r = await run("empty", "nope.html", "--json");
    expect(r.exitCode).toBe(1);
    const env = JSON.parse(r.stdout ?? "") as { ok: boolean; data: { skipped: { path: string }[] } };
    expect(env.ok).toBe(true);
    expect(env.data.skipped.map((s) => s.path)).toContain("nope.html");
  });

  it("leaves an existing page and an existing empty folder at exit 0", async () => {
    expect((await run("ok.html", "--json")).exitCode).toBe(0);
    expect((await run("empty", "--json")).exitCode).toBe(0);
  });
});
