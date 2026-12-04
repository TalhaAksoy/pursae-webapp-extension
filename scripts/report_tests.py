#!/usr/bin/env python3
"""Write docs/release/<candidate>/test-results.json with counts COMPUTED from command output.

Two kinds of evidence go into the file:

1. The automated suites, which this script runs itself
   (`go test -json ./...` and `node --test --test-reporter=tap tests/*.test.mjs`).
2. Harness runs from `docs/release/<candidate>/evidence/*.result.json` sidecars written by
   `scripts/run-evidence.sh`. For every sidecar the matching `.log` is parsed and
   its pass/fail counts are counted from the log text; the sidecar only supplies
   the command and the observed exit code. Nothing is typed by hand.

Sidecars are accepted only with exactly the keys `scripts/run-evidence.sh` writes;
a hand-added key (such as a hand-written waiver) is a hard error.

A run whose log shows failures, or whose exit code is non-zero, fails the report
and `make report-tests` exits non-zero. The only way to record a known-failing run
without failing the report is `docs/release/<candidate>/waivers.json`, which names the run
and states a reviewer-visible reason. Waived runs stay in the file, are counted
separately and never count as passing.

Results derived only from a process exit code (a harness that prints no countable
assertions) are reported as `unit: "run"` and totalled in their own bucket, so
they are never presented as passing assertions.

Usage:
    make report-tests
    python3 scripts/report_tests.py --skip-suites          # only re-parse logs
    python3 scripts/report_tests.py --evidence DIR --out FILE
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

sys.path.insert(0, str(ROOT / "scripts"))
from release_paths import plugin_version, release_dir  # noqa: E402

CANDIDATE_VERSION = plugin_version(ROOT)
RELEASE_DIR = release_dir(CANDIDATE_VERSION)
RELEASE_REL = str(RELEASE_DIR.relative_to(ROOT)) if RELEASE_DIR.is_relative_to(ROOT) else str(RELEASE_DIR)

OK_LINE = re.compile(r"^ok \d+ - ")
NOT_OK_LINE = re.compile(r"^(?:not ok|FAILED|FAIL) \d* ?-? ")
TAP_OK = re.compile(r"^ok \d+ - ")
PASSED_CHECKS = re.compile(r"Passed (\d+) [^.\n]*check")
COUNTERS = {
    "tests": re.compile(r"^# tests (\d+)$", re.M),
    "pass": re.compile(r"^# pass (\d+)$", re.M),
    "fail": re.compile(r"^# fail (\d+)$", re.M),
    "skipped": re.compile(r"^# skipped (\d+)$", re.M),
}


def run(argv: list[str], cwd: Path) -> subprocess.CompletedProcess:
    return subprocess.run(argv, cwd=str(cwd), capture_output=True, text=True)


def go_suites(root: Path) -> dict:
    go = os.environ.get("GO") or "go"
    result = run([go, "test", "-json", "./..."], root)
    tests: dict[str, dict] = {}
    packages: dict[str, str] = {}
    build_output = []
    for line in result.stdout.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            if line:
                build_output.append(line)
            continue
        try:
            event = json.loads(line)
        except ValueError:
            continue
        package = event.get("Package", "")
        action = event.get("Action")
        name = event.get("Test")
        if action == "output" and not name:
            text = event.get("Output", "").strip()
            if text and not text.startswith(("=== RUN", "--- PASS", "--- SKIP", "PASS", "ok ", "?", "FAIL")):
                build_output.append(text)
        if name:
            record = tests.setdefault(f"{package}/{name}", {"package": package, "name": name, "action": None})
            if action in ("pass", "fail", "skip"):
                record["action"] = action
        elif action in ("pass", "fail", "skip") and package:
            packages[package] = action
    top = [t for t in tests.values() if "/" not in t["name"]]
    subtests = [t for t in tests.values() if "/" in t["name"]]
    counts = lambda group, action: sum(1 for t in group if t["action"] == action)
    return {
        "command": f"{go} test -json ./...",
        "exit": result.returncode,
        "packages": packages,
        "top_level": {
            "total": len(top),
            "passed": counts(top, "pass"),
            "failed": counts(top, "fail"),
            "skipped": counts(top, "skip"),
        },
        "subtests": {
            "total": len(subtests),
            "passed": counts(subtests, "pass"),
            "failed": counts(subtests, "fail"),
            "skipped": counts(subtests, "skip"),
        },
        "failed_tests": [t["name"] for t in tests.values() if t["action"] == "fail"],
        "output_tail": build_output[-20:],
    }


def node_suites(root: Path) -> dict:
    node = os.environ.get("NODE") or "node"
    files = sorted(str(p.relative_to(root)) for p in (root / "tests").glob("*.test.mjs"))
    argv = [node, "--test", "--test-reporter=tap", *files]
    result = run(argv, root)
    text = result.stdout + result.stderr
    counters = {}
    for name, pattern in COUNTERS.items():
        match = pattern.search(text)
        counters[name] = int(match.group(1)) if match else None
    if counters.get("tests") is None:
        # Older reporters: count TAP lines instead.
        passed = len([l for l in text.splitlines() if TAP_OK.match(l)])
        failed = len([l for l in text.splitlines() if NOT_OK_LINE.match(l)])
        counters = {"tests": passed + failed, "pass": passed, "fail": failed, "skipped": 0}
    return {
        "command": " ".join([node, "--test", "--test-reporter=tap", *files]),
        "exit": result.returncode,
        "files": files,
        "counters": counters,
        "failed_tests": [l[7:] for l in text.splitlines() if NOT_OK_LINE.match(l) and TAP_OK.match(l.replace("not ok", "ok"))],
        "failed_lines": [l.strip() for l in text.splitlines() if l.startswith("not ok")],
        "output_tail": [l for l in text.strip().splitlines()[-12:]],
    }


SELF_NAMES = {"report-tests"}  # the reporter's own log is not test evidence


def classify(lines: list[str]) -> dict:
    """Count pass/fail from a harness log using a few explicit formats."""
    whole = "\n".join(lines).strip()
    if whole.startswith("{"):
        try:
            parsed = json.loads(whole)
        except ValueError:
            parsed = None
        if isinstance(parsed, dict):
            # One machine-readable record (capture/compare/media-replace runs).
            return {"unit": "record", "passed": 1, "failed": 0, "reported": {"json_keys": sorted(parsed)}}
    ok_lines = [l for l in lines if OK_LINE.match(l)]
    bad_lines = [l for l in lines if l.startswith("not ok ")]
    same_lines = [l for l in lines if l.startswith("SAME ")]
    diff_lines = [l for l in lines if l.startswith("DIFF ")]
    json_pass = json_fail = axe_pages = axe_bad = 0
    json_lines = 0
    reported: dict[str, int] = {}
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("{") and stripped.endswith("}"):
            try:
                event = json.loads(stripped)
            except ValueError:
                continue
            if not isinstance(event, dict):
                continue
            json_lines += 1
            if "violations" in event:
                axe_pages += 1
                if event["violations"]:
                    axe_bad += 1
            elif "ok" in event:
                if event["ok"]:
                    json_pass += 1
                else:
                    json_fail += 1
        match = PASSED_CHECKS.search(stripped)
        if match:
            reported["checks_reported_by_log"] = int(match.group(1))
    match = re.search(r"(\d+) rows, (\d+) same-origin requests", "\n".join(lines))
    if match:
        reported["live_check_rows"] = int(match.group(1))
        reported["same_origin_requests"] = int(match.group(2))
    if axe_pages:
        return {"unit": "page", "passed": axe_pages - axe_bad, "failed": axe_bad, "reported": reported}
    if ok_lines or bad_lines:
        return {"unit": "assertion", "passed": len(ok_lines), "failed": len(bad_lines), "reported": reported}
    if same_lines or diff_lines:
        return {"unit": "field", "passed": len(same_lines), "failed": len(diff_lines), "reported": reported}
    if json_lines:
        if json_pass or json_fail:
            return {"unit": "scenario", "passed": json_pass, "failed": json_fail, "reported": reported}
        return {"unit": "record", "passed": json_lines, "failed": 0, "reported": reported}
    if "checks_reported_by_log" in reported:
        return {"unit": "check", "passed": reported["checks_reported_by_log"], "failed": 0, "reported": reported}
    if "live_check_rows" in reported:
        return {"unit": "run", "passed": 1, "failed": 0, "reported": reported}
    return {"unit": "run", "passed": 1, "failed": 0, "reported": reported}


SIDECAR_KEYS = {"name", "command", "started_utc", "finished_utc", "exit", "log", "note", "scrubbed"}


def load_waivers(path: Path) -> dict:
    """Waivers are explicit, tracked and reviewer-visible, or they do not exist."""
    if not path.is_file():
        return {}
    document = json.loads(path.read_text())
    waivers = {}
    for entry in document.get("waivers", []):
        run = entry.get("run")
        reason = (entry.get("reason") or "").strip()
        if not run or not reason:
            raise SystemExit(f"report-tests: {path.name}: every waiver needs a run name and a reason")
        waivers[run] = reason
    return waivers


def harness_runs(evidence: Path, waivers: dict) -> list[dict]:
    runs = []
    for sidecar in sorted(evidence.rglob("*.result.json")):
        meta = json.loads(sidecar.read_text())
        unknown = set(meta) - SIDECAR_KEYS
        if unknown:
            raise SystemExit(
                f"report-tests: {sidecar.name} has keys {sorted(unknown)} that scripts/run-evidence.sh never writes; "
                "sidecars must be exactly what the runner produced (waivers belong in docs/release/<candidate>/waivers.json)")
        if meta.get("name") in SELF_NAMES:
            continue
        log_name = meta.get("log", sidecar.stem + ".log")
        log_path = Path(log_name) if os.path.isabs(log_name) else sidecar.parent / log_name
        lines = log_path.read_text(errors="replace").splitlines() if log_path.is_file() else []
        counts = classify(lines)
        failed_by_log = counts["failed"] > 0
        failed_by_exit = meta.get("exit") != 0
        name = meta.get("name", sidecar.stem)
        runs.append(
            {
                "name": name,
                "command": meta.get("command"),
                "started_utc": meta.get("started_utc"),
                "finished_utc": meta.get("finished_utc"),
                "exit": meta.get("exit"),
                "log": str(log_path.relative_to(ROOT)) if log_path.is_relative_to(ROOT) else str(log_path),
                "unit": counts["unit"],
                "passed": counts["passed"],
                "failed": counts["failed"],
                "failed_by_exit": failed_by_exit,
                "failed_by_log": failed_by_log,
                "ok": not (failed_by_exit or failed_by_log),
                "waived": name in waivers,
                "waiver_reason": waivers.get(name),
                "reported": counts["reported"],
                "note": meta.get("note", ""),
            }
        )
    return runs


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--evidence", default=str(RELEASE_DIR / "evidence"))
    parser.add_argument("--out", default=str(RELEASE_DIR / "test-results.json"))
    parser.add_argument("--waivers", default=str(RELEASE_DIR / "waivers.json"))
    parser.add_argument("--skip-suites", action="store_true", help="only re-parse existing evidence")
    args = parser.parse_args()

    evidence = Path(args.evidence)
    waivers = load_waivers(Path(args.waivers))
    data = {
        "schema": 2,
        "generated_utc": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "generated_by": "scripts/report_tests.py (make report-tests)",
        "note": "counts are parsed from real command output; nothing here is typed by hand",
        "candidate_version": json.loads((ROOT / "plugin.json").read_text())["version"],
        "suites": {},
        "totals": {},
        "harnesses": [],
        "evidence_directory": str(evidence.relative_to(ROOT)) if evidence.is_relative_to(ROOT) else str(evidence),
    }
    # The waiver pointer is only recorded when the file it names exists: a field
    # that resolves to nothing advertises a mechanism with no file behind it.
    waivers_path = Path(args.waivers)
    if waivers_path.is_file():
        data["waivers_file"] = str(waivers_path.relative_to(ROOT)) if waivers_path.is_relative_to(ROOT) else str(waivers_path)
    if args.skip_suites and Path(args.out).is_file():
        previous = json.loads(Path(args.out).read_text())
        data["suites"] = previous.get("suites", {})
    else:
        data["suites"]["go"] = go_suites(ROOT)
        data["suites"]["node"] = node_suites(ROOT)

    data["harnesses"] = harness_runs(evidence, waivers) if evidence.is_dir() else []

    go = data["suites"].get("go", {})
    node = data["suites"].get("node", {})
    node_counts = node.get("counters", {})

    def bucket(runs):
        checks = [r for r in runs if r["unit"] != "run"]
        exit_only = [r for r in runs if r["unit"] == "run"]
        return {
            "runs": len(runs),
            "checks_passed": sum(r["passed"] for r in checks),
            "checks_failed": sum(r["failed"] for r in checks),
            "exit_code_only_ok": sum(1 for r in exit_only if r["ok"]),
            "exit_code_only_failed": sum(1 for r in exit_only if not r["ok"]),
            "ok": all(r["ok"] for r in runs),
        }

    counted = bucket([r for r in data["harnesses"] if not r["waived"]])
    waived = bucket([r for r in data["harnesses"] if r["waived"]])
    data["totals"] = {
        "go": {
            "total": go.get("top_level", {}).get("total", 0) + go.get("subtests", {}).get("total", 0),
            "passed": go.get("top_level", {}).get("passed", 0) + go.get("subtests", {}).get("passed", 0),
            "failed": go.get("top_level", {}).get("failed", 0) + go.get("subtests", {}).get("failed", 0),
            "skipped": go.get("top_level", {}).get("skipped", 0) + go.get("subtests", {}).get("skipped", 0),
        },
        "node": {
            "total": node_counts.get("tests") or 0,
            "passed": node_counts.get("pass") or 0,
            "failed": node_counts.get("fail") or 0,
            "skipped": node_counts.get("skipped") or 0,
        },
        "harness_checks": {
            "passed": counted["checks_passed"],
            "failed": counted["checks_failed"],
            "note": "assertions/pages/scenarios/fields/records parsed from harness logs",
        },
        "harness_exit_code_only_runs": {
            "total": counted["exit_code_only_ok"] + counted["exit_code_only_failed"],
            "ok": counted["exit_code_only_ok"],
            "failed": counted["exit_code_only_failed"],
            "note": "harnesses that printed no countable results; pass/fail is the process exit code only",
        },
        "waived": {
            "runs": waived["runs"],
            "checks_passed": waived["checks_passed"],
            "checks_failed": waived["checks_failed"],
            "exit_code_only_ok": waived["exit_code_only_ok"],
            "exit_code_only_failed": waived["exit_code_only_failed"],
            "reasons": [{"run": r["name"], "reason": r["waiver_reason"]} for r in data["harnesses"] if r["waived"]],
            "note": "recorded but never counted as passing",
        },
        "ok": counted["ok"] and not go.get("exit") and not node.get("exit"),
    }
    totals = data["totals"]
    totals["all"] = {
        "checks_passed": totals["go"]["passed"] + totals["node"]["passed"] + counted["checks_passed"],
        "checks_failed": totals["go"]["failed"] + totals["node"]["failed"] + counted["checks_failed"],
        "skipped": totals["go"]["skipped"] + totals["node"]["skipped"],
        "exit_code_only_runs_ok": counted["exit_code_only_ok"],
        "exit_code_only_runs_failed": counted["exit_code_only_failed"],
        "waived_runs": waived["runs"],
    }
    # The package identity is copied from provenance.json when it exists, so the
    # two machine-generated files cannot disagree. A provenance that describes a
    # different artifact (for example the pre-tag candidate record while the
    # release commit is still being prepared) is not copied: copying it would
    # claim the wrong ZIP for this run.
    provenance = RELEASE_DIR / "provenance.json"
    if provenance.is_file():
        recorded = json.loads(provenance.read_text())
        recorded_package = ROOT / recorded["artifact"]["package"]["file"]
        recorded_sha = recorded["artifact"]["package"]["sha256"]
        current_sha = hashlib.sha256(recorded_package.read_bytes()).hexdigest() if recorded_package.is_file() else None
        if current_sha != recorded_sha:
            print(
                "report-tests: provenance.json describes "
                + (recorded_sha[:16] if recorded_sha else "no package")
                + " but the artifact on disk is "
                + ((current_sha[:16]) if current_sha else "missing")
                + "; not copying it (run 'make provenance' at the release commit)",
                file=sys.stderr,
            )
        else:
            data["package"] = {
                "file": recorded["artifact"]["package"]["file"],
                "sha256": recorded["artifact"]["package"]["sha256"],
                "size": recorded["artifact"]["package"]["size"],
                "content_digest": recorded["artifact"]["package"]["content_digest"],
                "signature": recorded["artifact"]["package"]["signature"],
                "signing_key": recorded["signing"]["fingerprint"],
                "signing_key_label": recorded["signing"]["label"],
                "source": str(provenance.relative_to(ROOT)) if provenance.is_relative_to(ROOT) else str(provenance),
            }

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, indent=2) + "\n")

    total = data["totals"]["all"]
    print(f"report-tests: wrote {out.relative_to(ROOT) if out.is_relative_to(ROOT) else out}")
    print(
        "report-tests: go %d/%d, node %d/%d, harness checks %d passed / %d failed, "
        "exit-code-only runs %d ok / %d failed"
        % (
            totals["go"]["passed"], totals["go"]["total"], totals["node"]["passed"], totals["node"]["total"],
            totals["harness_checks"]["passed"], totals["harness_checks"]["failed"],
            counted["exit_code_only_ok"], counted["exit_code_only_failed"],
        )
    )
    if waived["runs"]:
        print("report-tests: waived (recorded, never counted as passing): "
              + ", ".join(r["name"] + " — " + str(r["waiver_reason"]) for r in data["harnesses"] if r["waived"]))
    failures = [r["name"] for r in data["harnesses"] if not r["waived"] and not r["ok"]]
    unknown_waivers = sorted(set(waivers) - {r["name"] for r in data["harnesses"]})
    if unknown_waivers:
        print("report-tests: FAILED (waivers.json names runs with no evidence: " + ", ".join(unknown_waivers) + ")",
              file=sys.stderr)
        return 1
    if not totals["ok"]:
        print(
            "report-tests: FAILED (go exit %s, node exit %s, failing harnesses: %s)"
            % (go.get("exit"), node.get("exit"), ", ".join(failures) or "none"),
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
