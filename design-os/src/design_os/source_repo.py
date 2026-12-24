"""Locate the ease-design checkout an editable install runs from.

Shared by ``update`` (which rebuilds that checkout) and ``doctor`` (which reports whether it
is the same release as the ``ui`` on PATH).
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import design_os


def is_repo_root(d: Path) -> bool:
    """True when ``d`` is the ease-design repo root — carries all three markers together."""
    return (
        (d / "design-os" / "pyproject.toml").is_file()
        and (d / "package.json").is_file()
        and (d / "knowledge").is_dir()
    )


def running_checkout() -> Path | None:
    """The checkout this package is loaded from, or ``None`` for a snapshot install."""
    for d in Path(design_os.__file__).resolve().parents:
        if is_repo_root(d):
            return d
    return None


def discover_repo() -> Path | None:
    """Locate the ease-design repo root, or ``None`` on a non-editable snapshot install.

    Order: explicit ``DESIGN_OS_REPO`` override (wins; still marker-validated so a bogus value
    degrades to NOT_EDITABLE rather than a broken build) → walk UP from the installed
    ``design_os`` package to the first ancestor carrying all three markers.
    """
    override = os.environ.get("DESIGN_OS_REPO")
    if override:
        cand = Path(override).expanduser().resolve()
        return cand if is_repo_root(cand) else None
    return running_checkout()


def checkout_ui_version(repo: Path) -> str | None:
    """The ``ui`` version ``repo``'s package.json declares, or ``None`` when it cannot be read."""
    try:
        version = json.loads((repo / "package.json").read_text(encoding="utf-8")).get("version")
    except (OSError, ValueError, AttributeError):
        return None
    return version if isinstance(version, str) else None
