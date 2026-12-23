#!/usr/bin/env python3
"""Offline self-check for an installed design-os skill folder.

ROOT is this skill directory, so the script works after a skill install copies
only skills/design-os/. It does not read the git checkout, plugin manifests, or
the network.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

REQUIRED_FILES = (
    "SKILL.md",
    "PRIVACY.md",
    "llms.txt",
    "docs/cookbook.md",
    "commands/doctor.md",
    "scripts/self_check.py",
)

PACKAGE_NAME = "ease-design"
FORBIDDEN_PACKAGE = "@easestart/design-os"
FORBIDDEN_SHELL_VAR = "$SKILL_DIR"

FENCE_RE = re.compile(r"```.*?```", re.DOTALL)
MD_LINK_RE = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")
BACKTICK_RE = re.compile(r"`([^`\n]+)`")
PATH_IN_TEXT_RE = re.compile(
    r"(?:"
    r"\$[A-Za-z_][A-Za-z0-9_]*/[^\s`'\"]+"
    r"|(?:\.\./)+[A-Za-z0-9._/-]+"
    r"|(?:skills/design-os|docs|commands|scripts|prompts)/[A-Za-z0-9._/-]+"
    r"|[A-Za-z0-9._-]+\.(?:md|txt|py)"
    r")"
)
FILE_SUFFIXES = (".md", ".txt", ".py")


def _read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def _is_external(target: str) -> bool:
    lowered = target.lower()
    return lowered.startswith(("http://", "https://", "mailto:"))


def _looks_like_local_path(target: str) -> bool:
    if not target or _is_external(target):
        return False
    if target.startswith("#"):
        return False
    if FORBIDDEN_SHELL_VAR in target or target.startswith("$") or target.startswith("~"):
        return True
    if target.startswith("..") or "/../" in f"/{target}/":
        return True
    if target.startswith(("skills/design-os/", "docs/", "commands/", "scripts/", "prompts/")):
        return True
    if "/" in target and target.endswith(FILE_SUFFIXES):
        return True
    return target.endswith(FILE_SUFFIXES)


def _iter_skill_refs(text: str) -> list[str]:
    refs: list[str] = []
    scanned = FENCE_RE.sub(" ", text)
    for match in MD_LINK_RE.finditer(scanned):
        refs.append(match.group(1).strip())
    for match in BACKTICK_RE.finditer(scanned):
        chunk = match.group(1).strip()
        if _looks_like_local_path(chunk) and " " not in chunk:
            refs.append(chunk)
            continue
        for token in PATH_IN_TEXT_RE.finditer(chunk):
            refs.append(token.group(0))
    # Catch unquoted relative paths the backtick/link scanners can miss.
    for token in PATH_IN_TEXT_RE.finditer(scanned):
        refs.append(token.group(0))
    for fence in FENCE_RE.finditer(text):
        for token in PATH_IN_TEXT_RE.finditer(fence.group(0)):
            refs.append(token.group(0))
    # Preserve order, drop duplicates.
    seen: set[str] = set()
    unique: list[str] = []
    for ref in refs:
        if ref not in seen:
            seen.add(ref)
            unique.append(ref)
    return unique


def _check_skill_ref(issues: list[str], raw: str) -> None:
    target = raw.split("#", 1)[0].strip()
    if not target or _is_external(target) or not _looks_like_local_path(target):
        return
    if FORBIDDEN_SHELL_VAR in target or target.startswith("$"):
        issues.append(f"SKILL.md uses a shell variable path that is not portable: {raw}")
        return
    if target.startswith("~"):
        issues.append(f"SKILL.md uses a home-directory path: {raw}")
        return
    if target.startswith("skills/design-os/"):
        issues.append(
            f"SKILL.md uses a repository-root path that a skill-only install does not contain: {raw}"
        )
        return
    candidate = (ROOT / target).resolve()
    try:
        candidate.relative_to(ROOT.resolve())
    except ValueError:
        issues.append(f"SKILL.md path escapes the skill folder: {raw}")
        return
    if not candidate.is_file():
        issues.append(f"SKILL.md references missing file: {raw}")


def main() -> int:
    issues: list[str] = []

    for rel in REQUIRED_FILES:
        path = ROOT / rel
        if not path.is_file() or path.stat().st_size == 0:
            issues.append(f"missing or empty required file: {rel}")

    skill_md = ROOT / "SKILL.md"
    if skill_md.is_file():
        text = _read("SKILL.md")
        if PACKAGE_NAME not in text:
            issues.append(f"SKILL.md does not name the published package {PACKAGE_NAME}")
        if FORBIDDEN_PACKAGE in text:
            issues.append(f"SKILL.md still names unpublished package {FORBIDDEN_PACKAGE}")
        if "npx ease-design" not in text:
            issues.append("SKILL.md does not tell the agent to run npx ease-design")
        if "python3 scripts/self_check.py" not in text:
            issues.append("SKILL.md does not tell the agent to run python3 scripts/self_check.py")
        if FORBIDDEN_SHELL_VAR in text:
            issues.append("SKILL.md still uses $SKILL_DIR; name the skill folder in words instead")
        for ref in _iter_skill_refs(text):
            _check_skill_ref(issues, ref)

    cookbook = ROOT / "docs/cookbook.md"
    if cookbook.is_file():
        text = _read("docs/cookbook.md")
        if "npx ease-design" not in text:
            issues.append("docs/cookbook.md does not use npx ease-design")
        if "python3 scripts/self_check.py" not in text:
            issues.append("docs/cookbook.md does not use python3 scripts/self_check.py")
        if FORBIDDEN_PACKAGE in text:
            issues.append(f"docs/cookbook.md still names unpublished package {FORBIDDEN_PACKAGE}")
        if FORBIDDEN_SHELL_VAR in text:
            issues.append("docs/cookbook.md still uses $SKILL_DIR")
        if "skills/design-os/scripts/self_check.py" in text:
            issues.append("docs/cookbook.md uses a repository-root self-check path")

    doctor = ROOT / "commands/doctor.md"
    if doctor.is_file():
        text = _read("commands/doctor.md")
        if "npx ease-design doctor" not in text:
            issues.append("commands/doctor.md does not use npx ease-design doctor")
        if "python3 scripts/self_check.py" not in text:
            issues.append("commands/doctor.md does not use python3 scripts/self_check.py")
        if FORBIDDEN_SHELL_VAR in text:
            issues.append("commands/doctor.md still uses $SKILL_DIR")

    llms = ROOT / "llms.txt"
    if llms.is_file() and PACKAGE_NAME not in _read("llms.txt"):
        issues.append(f"llms.txt does not name the published package {PACKAGE_NAME}")

    privacy = ROOT / "PRIVACY.md"
    if privacy.is_file():
        text = _read("PRIVACY.md")
        if "PolyForm Shield" not in text:
            issues.append("PRIVACY.md does not name the PolyForm Shield license")
        if "source-available" not in text:
            issues.append("PRIVACY.md does not describe the license as source-available")
        if re.search(r"\bopen source\b", text, flags=re.IGNORECASE):
            issues.append("PRIVACY.md incorrectly describes the license as open source")

    if issues:
        for item in issues:
            print(f"FAIL: {item}", file=sys.stderr)
        return 1

    print("ok: design-os skill self-check passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
