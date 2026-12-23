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

# Backtick paths that name a file shipped with this skill.
SKILL_PATH_RE = re.compile(
    r"`((?:docs|commands|scripts)/[A-Za-z0-9._/-]+|[A-Za-z0-9._-]+\.(?:md|txt|py))`"
)

PACKAGE_NAME = "ease-design"
FORBIDDEN_PACKAGE = "@easestart/design-os"


def _read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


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
        for match in SKILL_PATH_RE.finditer(text):
            rel = match.group(1)
            if rel == "SKILL.md":
                continue
            target = (ROOT / rel).resolve()
            try:
                target.relative_to(ROOT.resolve())
            except ValueError:
                issues.append(f"SKILL.md path escapes the skill folder: {rel}")
                continue
            if not target.is_file():
                issues.append(f"SKILL.md references missing file: {rel}")

    cookbook = ROOT / "docs/cookbook.md"
    if cookbook.is_file():
        text = _read("docs/cookbook.md")
        if "npx ease-design" not in text:
            issues.append("docs/cookbook.md does not use npx ease-design")
        if FORBIDDEN_PACKAGE in text:
            issues.append(f"docs/cookbook.md still names unpublished package {FORBIDDEN_PACKAGE}")

    doctor = ROOT / "commands/doctor.md"
    if doctor.is_file():
        text = _read("commands/doctor.md")
        if "npx ease-design doctor" not in text:
            issues.append("commands/doctor.md does not use npx ease-design doctor")
        if "scripts/self_check.py" not in text:
            issues.append("commands/doctor.md does not name scripts/self_check.py")

    llms = ROOT / "llms.txt"
    if llms.is_file() and PACKAGE_NAME not in _read("llms.txt"):
        issues.append(f"llms.txt does not name the published package {PACKAGE_NAME}")

    if issues:
        for item in issues:
            print(f"FAIL: {item}", file=sys.stderr)
        return 1

    print("ok: design-os skill self-check passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
