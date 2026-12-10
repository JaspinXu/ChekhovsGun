"""Packaging and install docs: the user-facing steps must exist in both READMEs."""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ZH = (ROOT / "README.md").read_text(encoding="utf-8")
EN = (ROOT / "README.en.md").read_text(encoding="utf-8")
RELEASE = (ROOT / ".github/workflows/release.yml").read_text(encoding="utf-8")
ISSUES = "https://github.com/JaspinXu/ChekhovsGun/issues"


def test_unsigned_binary_steps_in_both_readmes():
    for text, words in ((ZH, ("SmartScreen", "仍要运行", "Gatekeeper", "xattr")),
                        (EN, ("SmartScreen", "Run anyway", "Gatekeeper", "xattr"))):
        for w in words:
            assert w in text, w


def test_linux_build_pins_an_old_runner_and_states_glibc():
    assert "ubuntu-latest" not in re.search(r"build:.*?extension:", RELEASE, re.S).group(0)
    assert "ubuntu-22.04" in RELEASE
    assert "glibc" in ZH and "glibc" in EN


def test_upgrade_steps_work_with_default_unzip_tools():
    assert "导出" in ZH and "Export" in EN
    assert "Finder" in ZH and "Finder" in EN
    assert "加载来源" in ZH and "Loaded from" in EN


def test_from_source_installs_tray_extra():
    assert 'pip install -e ".[tray]"' in ZH and 'pip install -e ".[tray]"' in EN
    assert "\n   pip install -e .\n" not in ZH + EN


def test_troubleshooting_and_issue_link():
    assert "## 遇到问题" in ZH and "## Troubleshooting" in EN
    assert ISSUES in ZH and ISSUES in EN
    assert (ROOT / ".github/ISSUE_TEMPLATE/bug_report.yml").exists()
