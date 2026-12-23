---
description: Diagnose DESIGN:OS CLI installation, plugin manifests, skill files, and local verification gates
allowed-tools: Bash, Read, Glob
---

# `design-os` `/doctor` Diagnostics

Run a read-only diagnostic check of the `design-os` installation and repository health. Do **not** modify, create, or delete any files during this check.

## Steps

1. **Run the deterministic self-check script**:
   - Inside a `design-os` checkout: `python3 scripts/self_check.py`
   - After a skill-only install: from inside the installed `design-os` skill directory, run `python3 scripts/self_check.py`, or run `python3 <path-to-design-os-skill>/scripts/self_check.py`

2. **Check installed skill locations** across active agent harnesses:
   - Claude Code: `~/.claude/skills/design-os/SKILL.md` or `.claude-plugin/marketplace.json`
   - OpenAI Codex: `~/.codex/skills/design-os/SKILL.md` or `.codex-plugin/plugin.json`
   - Gemini CLI / Antigravity: `~/.gemini/skills/design-os/SKILL.md`
   - Cross-agent `.agents`: `~/.agents/skills/design-os/SKILL.md`
3. **Report a concise health table** covering:
   - Manifest integrity (`.claude-plugin`, `.codex-plugin`, `.agents/plugins`, `.factory-plugin`)
   - Canonical skill (`skills/design-os/SKILL.md`)
   - Trust & privacy governance (`PRIVACY.md`, `SECURITY.md`, `LICENSE`)
   - Domain command readiness (`npx ease-design doctor`, or `ui doctor` when installed globally)
