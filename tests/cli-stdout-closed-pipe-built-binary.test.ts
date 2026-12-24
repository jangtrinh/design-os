/**
 * A reader that stops early (`ui gate page.html | head`) closes the pipe while
 * the CLI is still writing. Node reports that as an 'error' event on stdout, and
 * an unhandled one kills the process with a stack trace and exit 1, so a passing
 * command looked like a failing one.
 *
 * MUST spawn dist/cli.js through a real pipe: the entrypoint owns the handler, and
 * an imported run() never reaches it. The output must exceed the 64KB pipe buffer,
 * or the write completes before the reader goes away and the case proves nothing.
 */
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";

const CLI = join(fileURLToPath(new URL("..", import.meta.url)), "dist", "cli.js");

interface Outcome {
  code: number | null;
  stderr: string;
  received: number;
}

/** Run the built CLI and close its stdout after the first chunk, as `head -1` does. */
function closeAfterFirstChunk(args: string[]): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let received = 0;
    child.stdout.once("data", (chunk: Buffer) => {
      received = chunk.length;
      child.stdout.destroy();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stderr, received }));
  });
}

describe("built binary survives a reader that closes the pipe early", () => {
  it("a passing command still exits 0 and prints no stack trace", async () => {
    const r = await closeAfterFirstChunk(["schema", "--json"]);
    expect(r.received).toBeGreaterThan(0);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
  });

  it("a failing gate keeps its own exit code", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ui-closed-pipe-"));
    try {
      const page = join(dir, "page.html");
      const rows = Array.from(
        { length: 400 },
        (_, i) => `<p style="font-size:${9 + (i % 4)}px;color:#99${String(i % 10)}">row ${i}</p>`,
      );
      writeFileSync(page, `<!doctype html><html><body>${rows.join("\n")}</body></html>`);
      const r = await closeAfterFirstChunk(["gate", page, "--json"]);
      expect(r.received).toBeGreaterThan(0);
      expect(r.stderr).toBe("");
      expect(r.code).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
