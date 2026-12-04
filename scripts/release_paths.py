#!/usr/bin/env python3
"""Single source for the per-release output directory.

Release records are kept per candidate: the rc.2 candidate lives in
`docs/release/rc2/`, so the next candidate must write to its own directory
instead of editing a recorded one. The directory is derived from the version in
`plugin.json` (a function of the product, not a hand-typed path):

    0.1.0-rc.2  ->  docs/release/rc2
    0.1.0-rc.3  ->  docs/release/rc3
    0.1.0-beta.1->  docs/release/beta1
    0.1.0       ->  docs/release/0.1.0

Callers may still override every path explicitly (OUT, EVIDENCE_DIR,
--out/--evidence/--waivers), which is what the scripts do; this module only
provides the default.

Usage: release_paths.py [--root DIR] [--version V]   # prints docs/release/<label>
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def release_label(version: str) -> str:
    """Return the short record label used for docs/release/<label>."""
    base, _, prerelease = version.partition("-")
    if not prerelease:
        return version
    # rc.3 -> rc3, beta.2 -> beta2, alpha-1 -> alpha1
    return re.sub(r"[^0-9A-Za-z]+", "", prerelease)


def release_dir(version: str) -> Path:
    return ROOT / "docs/release" / release_label(version)


def plugin_version(root: Path | None = None) -> str:
    path = (root or ROOT) / "plugin.json"
    return str(json.loads(path.read_text())["version"])


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", default=str(ROOT))
    parser.add_argument("--version", default=None)
    args = parser.parse_args()
    root = Path(args.root)
    version = args.version or plugin_version(root)
    label = release_label(version)
    print(f"docs/release/{label}")


if __name__ == "__main__":
    main()
