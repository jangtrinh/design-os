import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SKILL_DIR = join(REPO_ROOT, "skills/design-os");
const SKILL_MD = join(SKILL_DIR, "SKILL.md");

const REQUIRED_SKILL_FILES = [
  "SKILL.md",
  "PRIVACY.md",
  "llms.txt",
  "docs/cookbook.md",
  "commands/doctor.md",
  "scripts/self_check.py",
] as const;

const temps: string[] = [];

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function copySkill(): string {
  const dest = mkdtempSync(join(tmpdir(), "design-os-skill-"));
  temps.push(dest);
  cpSync(SKILL_DIR, dest, { recursive: true });
  return dest;
}

function runSkillCheck(cwd: string): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync("python3", ["scripts/self_check.py"], {
      cwd,
      encoding: "utf8",
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    const failed = err as { status?: number; stdout?: string; stderr?: string };
    return {
      status: failed.status ?? 1,
      stdout: failed.stdout ?? "",
      stderr: failed.stderr ?? "",
    };
  }
}

describe("skills/design-os", () => {
  it("ships every file SKILL.md tells the agent to load", () => {
    for (const rel of REQUIRED_SKILL_FILES) {
      expect(readFileSync(join(SKILL_DIR, rel), "utf8").length).toBeGreaterThan(0);
    }
  });

  it("points at the published ease-design package and CLI commands", () => {
    const text = readFileSync(SKILL_MD, "utf8");
    expect(text).toContain("npx ease-design init --runtime");
    expect(text).toContain("npx ease-design doctor");
    expect(text).not.toContain("@easestart/design-os");
    expect(readFileSync(join(REPO_ROOT, "package.json"), "utf8")).toContain('"name": "ease-design"');
  });

  it("skill self-check passes from a copied install folder", () => {
    const installed = copySkill();
    const result = runSkillCheck(installed);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("ok: design-os skill self-check passed");
  });

  it("skill self-check fails when a referenced file is missing", () => {
    const installed = copySkill();
    rmSync(join(installed, "docs/cookbook.md"));
    const result = runSkillCheck(installed);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("docs/cookbook.md");
  });

  it("skill self-check fails when SKILL.md names the unpublished package", () => {
    const installed = copySkill();
    const skillPath = join(installed, "SKILL.md");
    writeFileSync(
      skillPath,
      readFileSync(skillPath, "utf8").replaceAll("ease-design", "@easestart/design-os"),
    );
    const result = runSkillCheck(installed);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/ease-design|@easestart\/design-os/);
  });
});
