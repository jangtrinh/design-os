"""``design-os doctor [--json]`` — verify the umbrella's runtime dependencies.

Deterministic composition check (no model/network): locates the ``ui`` kernel and
``node`` (required) plus the optional Node/Python hands (figma-agent, recall, pixelshot,
a11y-audit, page-shot) and the scroll-cinema asset toolchain (gflow, ffmpeg, cwebp).
The envelope always carries the full ``checks`` list; the top-level ``ok`` and the exit
code both mirror health (0 healthy / 1 a required dependency is missing).
"""

from __future__ import annotations

import shutil
import subprocess
from typing import Annotated, Any

import typer

from design_os import __version__
from design_os.envelope import JsonFlag, emit, ok_env
from design_os.kernel import (
    MIN_UI_VERSION,
    compare_ui_versions,
    meets_min_ui_version,
    resolve_ui,
    ui_below_floor,
    ui_version,
)
from design_os.report_style import check_item, rule_header
from design_os.source_repo import checkout_ui_version, running_checkout

_COMMAND = "doctor"


def _probe_version(cmd: list[str], *, timeout: float = 10.0) -> str | None:
    """Run a ``--version``-style probe; return stripped stdout or ``None`` on any failure.

    Subprocess failures (missing binary, timeout, OS error, non-zero exit) degrade to
    ``None`` rather than crashing the doctor.
    """
    try:
        proc = subprocess.run(  # noqa: S603 - cmd built from a resolved absolute path
            cmd, capture_output=True, text=True, timeout=timeout
        )
    except (FileNotFoundError, subprocess.TimeoutExpired, OSError):
        return None
    if proc.returncode != 0:
        return None
    # FIRST LINE ONLY. Most probes print one line, but ffmpeg prints a multi-line build
    # banner (`ffmpeg version 8.0.1 …` + compiler + configure flags) — carrying that whole
    # blob into the envelope and the one-line-per-check text render is worse than useless.
    first, _, _ = proc.stdout.strip().partition("\n")
    return first.strip() or None


def _check_ui() -> dict[str, Any]:
    path = resolve_ui()
    if path is None:
        return {
            "name": "ui",
            "required": True,
            "found": False,
            "version": None,
            "path": None,
            "meets_min_version": None,
        }
    # Kernel present but the version probe failing degrades to version=None (still "found")
    # — see kernel.ui_version()'s own degrade-don't-crash discipline.
    version = ui_version()
    return {
        "name": "ui",
        "required": True,
        "found": True,
        "version": version,
        "path": path,
        "meets_min_version": meets_min_ui_version(version),
    }


def _check_conductor(installed_ui: str | None) -> dict[str, Any]:
    """This package itself, and whether its checkout is the same release as the ``ui`` on PATH.

    An editable install runs whatever its checkout holds, while ``ui`` may come from npm. The
    two then drift apart: commands are missing here and nothing says why. ``matches_ui`` is
    ``None`` when either side is unknown, so an unknown is never reported as a match.
    """
    repo = running_checkout()
    source_ui = checkout_ui_version(repo) if repo is not None else None
    order = compare_ui_versions(source_ui, installed_ui)
    return {
        "name": "design-os",
        "required": True,
        "found": True,
        "version": __version__,
        "path": str(repo) if repo is not None else None,
        "checkout_ui_version": source_ui,
        "matches_ui": None if order is None else order == 0,
    }


def _check_node() -> dict[str, Any]:
    path = shutil.which("node")
    if path is None:
        return {"name": "node", "required": True, "found": False, "version": None, "path": None}
    return {
        "name": "node",
        "required": True,
        "found": True,
        "version": _probe_version([path, "--version"]),
        "path": path,
    }


def _check_optional(name: str, probe: bool) -> dict[str, Any]:
    path = shutil.which(name)
    # T0: optional hands report presence only by default. T1: `--versions` opts into probing
    # each found hand's `--version` (degrades to None on any failure — see _probe_version).
    # Known degrade: `cwebp --version` is not a valid option (exit 1; its form is `-version`),
    # so cwebp reports found-without-version. Presence is what the preflight needs.
    version = _probe_version([path, "--version"]) if (path is not None and probe) else None
    return {
        "name": name,
        "required": False,
        "found": path is not None,
        "version": version,
        "path": path,
    }


def _render_text(checks: list[dict[str, Any]], ok: bool) -> str:
    present = sum(1 for c in checks if c["found"])
    lines: list[str] = [rule_header("doctor", "READY" if ok else "CHECK"), ""]
    for c in checks:
        if c["found"]:
            ver = f" {c['version']}" if c["version"] else ""
            loc = f" ({c['path']})" if c["path"] else ""
            # Version-gate (spec 019 phase 3): a resolved `ui` whose version parses as a
            # genuine semver BELOW the floor is a SOFT warn, not a fail — health (ok/exit
            # code) never keys off this, only the glyph. An unknown/unparseable version is
            # NOT warned (it is not actionably "old"), so it renders as a plain `done`.
            if c["name"] == "ui" and ui_below_floor(c["version"]):
                hint = f"below floor {MIN_UI_VERSION}, run `design-os update`"
                lines.append(check_item("warn", f"{c['name']}{ver}{loc}", hint))
            elif c.get("matches_ui") is False:
                ui = next(k["version"] for k in checks if k["name"] == "ui")
                versions = f"its checkout is ui {c['checkout_ui_version']}, the ui on PATH is {ui}"
                if compare_ui_versions(c["checkout_ui_version"], ui) == -1:
                    hint = f"{versions}: update that checkout"
                else:
                    hint = f"{versions}: run `design-os update`, or `npm install -g ease-design` if ui came from npm"
                lines.append(check_item("warn", f"{c['name']}{ver}{loc}", hint))
            else:
                lines.append(check_item("done", f"{c['name']}{ver}{loc}"))
        else:
            # OK/MISS semantics preserved: a missing REQUIRED dep is a hard `fail`
            # (drives exit 1); a missing OPTIONAL hand is `pending` (health-neutral).
            state = "fail" if c["required"] else "pending"
            tag = "required" if c["required"] else "optional"
            lines.append(check_item(state, f"{c['name']} — {tag}"))
    lines.append("")
    lines.append(f"{'ok' if ok else 'FAIL'} — {present}/{len(checks)} present")
    return "\n".join(lines) + "\n"


def doctor(
    versions: Annotated[
        bool, typer.Option("--versions", help="Probe optional hands' versions too")
    ] = False,
    json_: JsonFlag = False,
) -> None:
    """Verify the design-os runtime: the `ui` kernel, node, and optional hands."""
    ui_check = _check_ui()
    checks: list[dict[str, Any]] = [
        ui_check,
        _check_conductor(ui_check["version"]),
        _check_node(),
        _check_optional("figma-agent", versions),
        _check_optional("recall", versions),
        _check_optional("pixelshot", versions),
        _check_optional("a11y-audit", versions),
        _check_optional("page-shot", versions),
        # Scroll-cinema asset toolchain (spec 021, issue #97). Optional — the studio ships
        # without it and committed renders still serve — but absence must be REPORTED here
        # rather than discovered mid-generation, after video credits are already spent.
        # `gflow` carries no `--version`-safe stdout contract beyond its Click default, so it
        # rides the same probe as the hands. Pillow is deliberately NOT checked: it is
        # gflow's own dependency inside gflow's interpreter, and probing it from design-os's
        # interpreter would report a different environment's truth.
        _check_optional("gflow", versions),
        _check_optional("ffmpeg", versions),
        _check_optional("cwebp", versions),
    ]
    ok = all(c["found"] for c in checks if c["required"])
    data = {"checks": checks, "ok": ok}
    # Kernel semantics (mirrors ui's okJsonWithExit): the COMMAND ran, so the envelope is
    # ok:true in both states; health lives in data.ok and the EXIT CODE carries the gate
    # (0 healthy / 1 required dep missing). Envelope ok:false is reserved for the command
    # itself failing (usage error, crash) — the strict union in proposal.md §3.
    emit(ok_env(_COMMAND, data), json_mode=json_, text=_render_text(checks, ok), exit_code=0 if ok else 1)
