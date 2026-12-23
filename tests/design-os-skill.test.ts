import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const REPO_SELF_CHECK_INPUTS = [
  ".claude-plugin",
  ".codex-plugin",
  ".agents",
  ".factory-plugin",
  "README.md",
  "LICENSE",
  "PRIVACY.md",
  "SECURITY.md",
  "CONTRIBUTING.md",
  "CODE_OF_CONDUCT.md",
  "CHANGELOG.md",
  "llms.txt",
  "docs/cookbook.md",
  "commands/doctor.md",
  "prompts/doctor.md",
  "skills/design-os",
  "scripts/self_check.py",
  "assets/cover.png",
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

function copyRepoCheckTree(): string {
  const dest = mkdtempSync(join(tmpdir(), "design-os-repo-check-"));
  temps.push(dest);
  for (const rel of REPO_SELF_CHECK_INPUTS) {
    const from = join(REPO_ROOT, rel);
    const to = join(dest, rel);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to, { recursive: true });
  }
  return dest;
}

function runPython(script: string, cwd: string): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync("python3", [script], {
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

function runSkillCheck(cwd: string): { status: number; stdout: string; stderr: string } {
  return runPython("scripts/self_check.py", cwd);
}

function runRepoCheck(cwd: string): { status: number; stdout: string; stderr: string } {
  return runPython("scripts/self_check.py", cwd);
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
    expect(text).toContain("python3 scripts/self_check.py");
    expect(text).not.toContain("$SKILL_DIR");
    expect(text).not.toContain("@easestart/design-os");
    expect(readFileSync(join(REPO_ROOT, "package.json"), "utf8")).toContain('"name": "ease-design"');
  });

  it("keeps copied skill files in sync with intentional repo-root counterparts", () => {
    expect(readFileSync(join(SKILL_DIR, "llms.txt"), "utf8")).toBe(
      readFileSync(join(REPO_ROOT, "llms.txt"), "utf8"),
    );

    const skillPrivacy = readFileSync(join(SKILL_DIR, "PRIVACY.md"), "utf8");
    const repoPrivacy = readFileSync(join(REPO_ROOT, "PRIVACY.md"), "utf8");
    for (const text of [skillPrivacy, repoPrivacy]) {
      expect(text).toContain("PolyForm Shield");
      expect(text).toContain("source-available");
      expect(text.toLowerCase()).not.toContain("open source");
    }

    const skillCookbook = readFileSync(join(SKILL_DIR, "docs/cookbook.md"), "utf8");
    const repoCookbook = readFileSync(join(REPO_ROOT, "docs/cookbook.md"), "utf8");
    expect(skillCookbook).toContain("python3 scripts/self_check.py");
    expect(skillCookbook).toContain("python3 <path-to-design-os-skill>/scripts/self_check.py");
    expect(repoCookbook).toContain("python3 scripts/self_check.py");
    expect(repoCookbook).toContain("<path-to-design-os-skill>");
    expect(repoCookbook).not.toContain("python3 skills/design-os/scripts/self_check.py");
    expect(skillCookbook).not.toContain("$SKILL_DIR");
    expect(repoCookbook).not.toContain("$SKILL_DIR");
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

  it("skill self-check fails on repository-root, parent, prompts, variable, and markdown-link paths", () => {
    const cases: Array<{ inject: string; expectText: string }> = [
      { inject: "Load `skills/design-os/docs/cookbook.md`.", expectText: "skills/design-os/docs/cookbook.md" },
      { inject: "Load `../../README.md`.", expectText: "../../README.md" },
      { inject: "Load `prompts/doctor.md`.", expectText: "prompts/doctor.md" },
      { inject: "Run `python3 $SKILL_DIR/scripts/self_check.py`.", expectText: "$SKILL_DIR" },
      { inject: "See [missing](docs/missing.md).", expectText: "docs/missing.md" },
    ];

    for (const { inject, expectText } of cases) {
      const installed = copySkill();
      const skillPath = join(installed, "SKILL.md");
      writeFileSync(skillPath, `${readFileSync(skillPath, "utf8")}\n${inject}\n`);
      const result = runSkillCheck(installed);
      expect(result.status, inject).not.toBe(0);
      expect(result.stderr, inject).toContain(expectText);
    }
  });

  it("repo self-check fails when the skill self-check fails", () => {
    const repo = copyRepoCheckTree();
    expect(runRepoCheck(repo).status).toBe(0);

    writeFileSync(join(repo, "skills/design-os/scripts/self_check.py"), "raise SystemExit(1)\n");
    const result = runRepoCheck(repo);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("skills/design-os self-check failed");
  });
});
