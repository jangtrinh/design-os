# `design-os` Prompt & CLI Cookbook

Copy-paste recipes for the installed **DESIGN:OS CLI** skill. Resolve paths against this skill folder. The published npm package is `ease-design`; the binary is `ui`.

---

## 1. Generate & Scaffold

> "Initialize DESIGN:OS in this repo and wire our design tokens and verification gates for Claude Code and Codex."

```bash
npx ease-design scan
npx ease-design init --runtime claude   # or codex, antigravity, or --all
npx ease-design onboard
```

## 2. Audit & Verify

> "Audit our current frontend components against DESIGN:OS typography, spacing, and WCAG 2.2 AA contrast gates."

```bash
npx ease-design doctor
npx ease-design doctor --cwd .
```

## 3. Export & Automate

> "Scaffold a new product landing page with 2:1 axonometric B&W technical illustrations and SEO/AEO/GEO metadata."

After `init`, drive generation through the project's `/ui:*` commands. Keep the CLI as the source of truth; do not invent adapter files by hand.

---

## 4. CLI & Diagnostic Commands

```bash
# From inside the installed design-os skill directory
python3 scripts/self_check.py

# Or pass the skill folder explicitly
python3 <path-to-design-os-skill>/scripts/self_check.py

# Wire this project for your agent (or --all)
npx ease-design init --runtime <claude|codex|antigravity>

# Check the install (add --cwd <project> to check a project too)
npx ease-design doctor
```
