"""`design-os evolution [--dir] [--json]` — CliRunner tests + the LIVE paired assertion
(Art III): dana-desktop (real, dogfooded all session) must read DEAD-LOOP, an enterprise client project
(real, spec 006 P5's hand-wired loop) must read ALIVE. The live tests are skipped when the
checkouts aren't present (e.g. CI); the client project is read from `DESIGNOS_CLIENT_PROJECT` — they are read-only,
never write into either project.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest
from typer.testing import CliRunner

from design_os.cli import app
from design_os.report_style import rule_header

_DANA = Path("/Users/jang/Products/dana-desktop")
_CLIENT = Path(os.environ.get("DESIGNOS_CLIENT_PROJECT") or "/nonexistent/enterprise-client")
_PLATFORM_DS = Path("/Users/jang/Products/platform-design-system")


def test_no_ledger_json_envelope(runner: CliRunner, tmp_path: Path) -> None:
    res = runner.invoke(app, ["evolution", "--dir", str(tmp_path), "--json"])

    assert res.exit_code == 0
    env = json.loads(res.stdout)
    assert env["ok"] is True
    assert env["command"] == "evolution"
    assert env["data"]["verdict"] == "NO-LOOP"


def test_dead_loop_text_and_exit_zero(runner: CliRunner, tmp_path: Path) -> None:
    design_dir = tmp_path / "design"
    design_dir.mkdir()
    (design_dir / "memory.events.jsonl").write_text(
        json.dumps({"v": 1, "id": "e1", "t": "2026-07-17T12:00:00Z", "type": "token_change",
                     "data": {"path": "color.accent", "from": "#000", "to": "#111"}}) + "\n",
        encoding="utf-8",
    )

    res = runner.invoke(app, ["evolution", "--dir", str(tmp_path)])

    assert res.exit_code == 0  # a health report, not a gate — always exits 0
    # Phase 2 (spec 019): the verdict line now wraps in report_style.rule_header
    # ("evolution ──…── DEAD-LOOP") instead of the plain "evolution: DEAD-LOOP".
    assert rule_header("evolution", "DEAD-LOOP") in res.stdout


def test_wired_project_json_and_text(runner: CliRunner, tmp_path: Path) -> None:
    """spec 012 P2: a project fresh out of `ds init`/`ds import`'s wireFuelLine —
    heartbeat.json present, no ledger yet — reads WIRED, and the text report still
    names the heartbeat state (Art VIII) even with no ledger to report on."""
    design_dir = tmp_path / "design"
    design_dir.mkdir()
    (design_dir / "heartbeat.json").write_text(json.dumps({
        "version": 1,
        "tasks": [
            {"id": "a11y", "type": "ds-a11y", "interval": "1d"},
            {"id": "specimen", "type": "specimen", "interval": "1d"},
            {"id": "harvest", "type": "harvest", "interval": "12h"},
            {"id": "reflect", "type": "reflect", "interval": "24h", "params": {"minEvents": 5}},
        ],
    }), encoding="utf-8")
    (design_dir / "soul.md").write_text(
        "---\nstatus: draft\n---\n\n## Never\n\n## Always\n\n## Voice\n", encoding="utf-8",
    )

    res_json = runner.invoke(app, ["evolution", "--dir", str(tmp_path), "--json"])
    assert res_json.exit_code == 0
    env = json.loads(res_json.stdout)
    assert env["data"]["verdict"] == "WIRED"

    res_text = runner.invoke(app, ["evolution", "--dir", str(tmp_path)])
    assert res_text.exit_code == 0
    # Phase 2 (spec 019): verdict line now wraps in report_style.rule_header; every
    # other dimension line (Art VIII) is untouched, including this heartbeat line.
    assert rule_header("evolution", "WIRED") in res_text.stdout
    assert "heartbeat: wired (4 task(s)), wired but never fired" in res_text.stdout


@pytest.mark.skipif(not _DANA.is_dir(), reason="dana-desktop checkout not present on this machine")
def test_live_dana_is_dead_loop(runner: CliRunner) -> None:
    res = runner.invoke(app, ["evolution", "--dir", str(_DANA), "--json"])

    assert res.exit_code == 0
    env = json.loads(res.stdout)
    assert env["data"]["verdict"] == "DEAD-LOOP"
    assert env["data"]["ledger"]["insight_events"] == 0
    assert env["data"]["soul"]["ratified"] is False
    assert env["data"]["heartbeat"]["fired"] is False


@pytest.mark.skipif(not _CLIENT.is_dir(), reason="enterprise client checkout not present on this machine")
def test_live_client_is_dead_loop_because_nothing_graduates(runner: CliRunner) -> None:
    """The client project holds an insight, a ratified soul and a wired heartbeat — the old windowless rule
    read that as ALIVE. Its open gaps are weeks old and none has ever graduated, so the
    throughput clock reads DEAD-LOOP and prints the three numbers."""
    res = runner.invoke(app, ["evolution", "--dir", str(_CLIENT), "--json"])

    assert res.exit_code == 0
    env = json.loads(res.stdout)
    assert env["data"]["verdict"] == "DEAD-LOOP"
    assert env["data"]["clock"]["graduated_30d"] == 0
    text = runner.invoke(app, ["evolution", "--dir", str(_CLIENT)]).stdout
    assert "graduated in 30d: 0" in text and "median open-gap age:" in text
    assert env["data"]["ledger"]["insight_events"] > 0
    assert env["data"]["soul"]["ratified"] is True
    assert env["data"]["heartbeat"]["wired"] is True
    assert env["data"]["heartbeat"]["task_count"] == 5


@pytest.mark.skipif(not _PLATFORM_DS.is_dir(), reason="platform-design-system checkout not present")
def test_live_platform_ds_names_nested_store_and_stale_heartbeat(runner: CliRunner) -> None:
    res = runner.invoke(app, ["evolution", "--dir", str(_PLATFORM_DS), "--json"])
    assert res.exit_code == 0
    env = json.loads(res.stdout)
    codes = {item["code"] for item in env["data"]["proofDiagnostics"]}
    assert "nested-memory-store" in codes
    assert "heartbeat-never-recorded" in codes
