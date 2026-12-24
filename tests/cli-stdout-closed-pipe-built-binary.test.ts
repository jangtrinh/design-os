/**
 * A reader that stops early (`ui gate page.html | head`) closes the pipe while
 * the CLI is still writing. Node reports that as an 'error' event on stdout, and
 * an unhandled one kills the process with a stack trace and exit 1, so a passing
 * command looked like a failing one.
 *
 * MUST run dist/cli.js in a real shell pipeline. An imported run() never reaches
 * the entrypoint that owns the handler, and a child spawned by Node writes to a
 * socket whose buffer can swallow the whole output on Linux. The output must
 * exceed the 64KB pipe buffer, or the write ends before the reader is gone.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";

const CLI = join(fileURLToPath(new URL("..", import.meta.url)), "dist", "cli.js");
const PIPE_BUFFER = 64 * 1024;

/** `ui <args> | head -c 1`, reporting the exit code of ui itself. */
function pipedToHead(args: string[]): { code: number | null; stderr: string } {
  const r = spawnSync(
    "bash",
    ["-c", '"$@" | head -c 1 >/dev/null; exit "${PIPESTATUS[0]}"', "bash", process.execPath, CLI, ...args],
    { encoding: "utf8" },
  );
  return { code: r.status, stderr: r.stderr };
}

function outputSize(args: string[]): number {
  return spawnSync(process.execPath, [CLI, ...args], { maxBuffer: 16 * 1024 * 1024 }).stdout.length;
}

describe("built binary survives a reader that closes the pipe early", () => {
  let dir = "";
  let page = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "ui-closed-pipe-"));
    page = join(dir, "page.html");
    const rows = Array.from({ length: 400 }, (_, i) => `<p style="font-size:${9 + (i % 4)}px">row ${i}</p>`);
    writeFileSync(page, `<!doctype html><html><body>${rows.join("\n")}</body></html>`);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("a passing command still exits 0 and prints no stack trace", () => {
    const args = ["schema", "--json"];
    expect(outputSize(args)).toBeGreaterThan(PIPE_BUFFER);
    expect(pipedToHead(args)).toEqual({ code: 0, stderr: "" });
  });

  it("a failing gate keeps its own exit code", () => {
    const args = ["gate", page, "--json"];
    expect(outputSize(args)).toBeGreaterThan(PIPE_BUFFER);
    expect(pipedToHead(args)).toEqual({ code: 1, stderr: "" });
  });
});
