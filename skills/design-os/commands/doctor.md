---
description: Diagnose an installed DESIGN:OS skill folder and the ease-design CLI
allowed-tools: Bash, Read, Glob
---

# `design-os` `/doctor` Diagnostics

Run a read-only diagnostic check of the installed `design-os` skill and the `ease-design` CLI. Do **not** modify, create, or delete any files during this check.

## Steps

1. **Run the skill-folder self-check** from inside the installed `design-os` skill directory:
   ```bash
   python3 scripts/self_check.py
   ```
   Or pass the skill folder explicitly: `python3 <path-to-design-os-skill>/scripts/self_check.py`.
2. **Check the published CLI**:
   ```bash
   npx ease-design doctor
   ```
   Use `ui doctor` when `ease-design` is installed globally. Add `--cwd <project>` to check a project that already ran `init`.
3. **Check installed skill locations** across active agent harnesses:
   - Claude Code: `~/.claude/skills/design-os/SKILL.md`
   - OpenAI Codex: `~/.codex/skills/design-os/SKILL.md`
   - Gemini CLI / Antigravity: `~/.gemini/skills/design-os/SKILL.md`
   - Cross-agent `.agents`: `~/.agents/skills/design-os/SKILL.md`
4. **Report a concise health table** covering:
   - Skill folder completeness (`SKILL.md`, `docs/cookbook.md`, `commands/doctor.md`, `scripts/self_check.py`, `llms.txt`, `PRIVACY.md`)
   - Published package (`ease-design`) and CLI readiness (`npx ease-design doctor`, or `ui doctor` when installed globally)
   - Trust & privacy (`PRIVACY.md` in this skill folder)
