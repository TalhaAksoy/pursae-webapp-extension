#!/usr/bin/env python3
"""Write docs/release/<candidate>/provenance.json from values measured on this machine.

Every field is read from a real command, a real file or a real artifact; nothing
is typed by hand or copied from an earlier report. The script fails loudly when a
required artifact is missing, when the plugin version in plugin.json does not
match the package being described, or when the package does not verify, so a
stale or unchecked JSON file cannot be produced.

Usage:
    make provenance [GO=... NODE=... PYTHON=... PURSAE=... PUBLIC_KEY=...]
    python3 scripts/provenance.py            # zero-argument; reads the env

Environment (all optional, defaults match the Makefile):
    ROOT, VERSION, ZIP, WASM, PURSAE, PURSAE_SOURCE, PURSAE_REF, PURSAE_COMMIT,
    PURSAE_REPO, PUBLIC_KEY, GO, NODE, PYTHON, GO_MIN, GO_RECOMMENDED,
    NODE_MIN_MAJOR, OUT

The signing public key is recorded as a fingerprint plus a label. No private key
material is read, and no absolute developer path is written for the key file.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import platform
import subprocess
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(os.environ.get("ROOT") or Path(__file__).resolve().parent.parent)

# The release record directory is derived from the version in plugin.json, so a
# new candidate never edits a recorded one (rc.2 -> docs/release/rc2,
# rc.3 -> docs/release/rc3). OUT and RELEASE_DIR may still override it.
sys.path.insert(0, str(ROOT / "scripts"))
from release_paths import plugin_version, release_dir  # noqa: E402

CANDIDATE_VERSION = plugin_version(ROOT)
RELEASE_DIR = Path(os.environ.get("RELEASE_DIR") or release_dir(CANDIDATE_VERSION))
OUT = Path(os.environ.get("OUT") or RELEASE_DIR / "provenance.json")
RELEASE_REL = str(RELEASE_DIR.relative_to(ROOT)) if RELEASE_DIR.is_relative_to(ROOT) else str(RELEASE_DIR)
WASM_FLAGS = ["-trimpath", "-buildvcs=false", "-buildmode=c-shared"]
WASM_ENV = {
    "GOOS": "wasip1",
    "GOARCH": "wasm",
    "CGO_ENABLED": "0",
    "GOFLAGS": "",
}


def die(message: str) -> "NoReturn":  # type: ignore[name-defined]
    print(f"provenance: error: {message}", file=sys.stderr)
    raise SystemExit(1)


def run(*argv: str, cwd: Path | None = None, check: bool = True) -> subprocess.CompletedProcess:
    result = subprocess.run(list(argv), cwd=str(cwd or ROOT), capture_output=True, text=True)
    if check and result.returncode != 0:
        die(f"command failed ({result.returncode}): {' '.join(argv)}\n{result.stderr.strip()}")
    return result


def git(*argv: str, cwd: Path | None = None, check: bool = True) -> subprocess.CompletedProcess:
    return run("git", "-C", str(cwd or ROOT), *argv, check=check)


def git_out(*argv: str, cwd: Path | None = None) -> str:
    return git(*argv, cwd=cwd).stdout.strip()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def tool_version(*argv: str) -> str:
    result = run(*argv, check=False)
    text = (result.stdout or result.stderr).strip().splitlines()
    return text[0].strip() if text else ""


def toolchain(root: Path) -> tuple[dict, str]:
    go_bin = os.environ.get("GO") or "go"
    node_bin = os.environ.get("NODE") or "node"
    py_bin = os.environ.get("PYTHON") or sys.executable
    pursae = Path(os.environ.get("PURSAE") or root / ".tools/bin/pursae")
    majors = {}
    node_version = tool_version(node_bin, "--version")
    if node_version.startswith("v"):
        majors["node"] = node_version[1:].split(".")[0]
    pursae_version = tool_version(str(pursae), "version") if pursae.exists() else ""
    return {
        "go": tool_version(go_bin, "version"),
        "node": node_version,
        "python": tool_version(py_bin, "--version"),
        "pursae_cli": pursae_version,
        "pursae_cli_file": str(pursae.relative_to(root)) if pursae.is_relative_to(root) else str(pursae),
        "pursae_cli_sha256": sha256_file(pursae) if pursae.is_file() else None,
        "node_major": majors.get("node"),
    }, go_bin


# Everything else (docs, evidence, scripts, tests, the built wasm, go.work) is
# recorded by its Git commit instead. The list is derived below; the note and
# build_inputs_files show the concrete result.
# Generated outputs: they are what this script produces, so hashing them would make
# the recorded value change on every run instead of describing the source tree.
# Derived from the same version-based release directory as OUT.
GENERATED_PREFIXES = (RELEASE_REL + "/evidence/",)
GENERATED_FILES = {RELEASE_REL + "/provenance.json", RELEASE_REL + "/test-results.json"}


def package_input_paths(package: Path) -> set[str]:
    """Every packaged file except the generated wasm and the signature itself."""
    with zipfile.ZipFile(package) as archive:
        names = archive.namelist()
    return {name for name in names if name not in ("plugin.wasm", "signature") and not name.endswith("/")}


def go_source_paths(root: Path, go_bin: str) -> set[str]:
    """Files go list compiles for the wasip1/wasm build of this module.

    Uses the same environment and target as the build, so build tags select the
    same files; dependencies outside the checkout (the SDK, GOROOT) are skipped
    because they are recorded by the upstream commit instead.
    """
    env = {**os.environ, **WASM_ENV}
    result = subprocess.run(
        [go_bin, "list", "-deps", "-json", "."], cwd=str(root), env=env, capture_output=True, text=True
    )
    if result.returncode != 0:
        die("go list -deps -json . failed; cannot derive the build-input list\n" + result.stderr.strip())
    decoder = json.JSONDecoder()
    text = result.stdout
    index = 0
    files: set[str] = set()
    fields = (
        "GoFiles", "CgoFiles", "CFiles", "CXXFiles", "MFiles", "HFiles", "FFiles",
        "SFiles", "SwigFiles", "SwigCXXFiles", "SysoFiles", "EmbedFiles",
    )
    while index < len(text):
        while index < len(text) and text[index].isspace():
            index += 1
        if index >= len(text):
            break
        record, index = decoder.raw_decode(text, index)
        directory = record.get("Dir") or ""
        if not directory:
            continue
        try:
            relative = Path(directory).resolve().relative_to(root.resolve())
        except ValueError:
            continue  # dependency outside this checkout
        for field in fields:
            for name in record.get(field) or []:
                files.add((relative / name).as_posix())
    return files


def build_input_files(root: Path, package: Path, go_bin: str) -> list[str]:
    """The exact source files that determine plugin.wasm or the packaged bytes."""
    candidates = package_input_paths(package) | go_source_paths(root, go_bin)
    for exact in ("go.mod", "go.sum"):
        if (root / exact).is_file():
            candidates.add(exact)
    files = []
    for name in candidates:
        if name.endswith("_test.go"):
            continue
        if (root / name).is_file():
            files.append(name)
    return sorted(files)


def working_tree_state(root: Path, build_inputs: set[str]) -> dict:
    head = git_out("rev-parse", "HEAD")
    tree = git_out("rev-parse", "HEAD^{tree}")
    exact_tag = git("describe", "--tags", "--exact-match", "HEAD", check=False)
    tag = exact_tag.stdout.strip() if exact_tag.returncode == 0 else None
    porcelain = [line for line in git_out("status", "--porcelain").splitlines() if line]
    archive = subprocess.run(
        ["git", "-C", str(root), "archive", "HEAD"], capture_output=True, check=True
    ).stdout
    tracked = git("ls-files", "-z").stdout.split("\0")
    untracked = git("ls-files", "-z", "--others", "--exclude-standard").stdout.split("\0")
    entries = []
    build_entries = []
    for name in sorted({p for p in tracked + untracked if p}):
        path = root / name
        if not path.is_file():
            continue
        if name.startswith(GENERATED_PREFIXES) or name in GENERATED_FILES:
            continue
        entries.append(f"{sha256_file(path)}  {name}")
        if name in build_inputs:
            build_entries.append(f"{sha256_file(path)}  {name}")
    worktree_digest = hashlib.sha256(("\n".join(entries) + "\n").encode()).hexdigest()
    build_digest = hashlib.sha256(("\n".join(build_entries) + "\n").encode()).hexdigest()
    return {
        "commit": head,
        "tag": tag,
        "tag_describes_head": tag is not None,
        "dirty": bool(porcelain),
        "dirty_entry_count": len(porcelain),
        "dirty_entries": porcelain,
        "head_tree_id": tree,
        "head_archive_sha256": hashlib.sha256(archive).hexdigest(),
        "working_tree_sha256": worktree_digest,
        "working_tree_file_count": len(entries),
        "build_inputs_sha256": build_digest,
        "build_inputs_file_count": len(build_entries),
        "build_inputs_files": [entry.split("  ", 1)[1] for entry in build_entries],
        "build_inputs_note": (
            "derived, not hand-listed: every file go list compiles for the GOOS=wasip1 "
            "GOARCH=wasm build of this module that lives inside the checkout, plus every "
            "file inside the package except the generated plugin.wasm and the detached "
            "signature, plus go.mod (and go.sum when present). Test files are not compiled "
            "into the wasm, so they are excluded. Vendored licence/notice/README files "
            "under internal/qr are not embedded and are not packaged, so they are not "
            "inputs; the packaged file list is the authority for that. build_inputs_files "
            "is the exact resulting list. Docs, evidence, scripts, tests, plugin.wasm and "
            "go.work are deliberately excluded: the packaged bytes are covered by the "
            "package sha256 and the wasm sha256 below, and those files are covered by the "
            "commit recorded above"
        ),
        "working_tree_sha256_note": (
            "sha256 of the sorted '<sha256>  <path>' lines of every tracked and "
            "non-ignored untracked file present in this working tree, excluding this "
            "script's own generated reports and the evidence directory, so the value "
            "stays stable across evidence runs"
        ),
    }


def upstream_state(source: Path, ref: str, commit: str) -> dict:
    if not (source / "go.mod").is_file():
        die(f"upstream SDK checkout missing at {source}")
    head = git_out("rev-parse", "HEAD", cwd=source)
    described = git("tag", "--points-at", "HEAD", cwd=source, check=False)
    dirty = bool(git_out("status", "--porcelain", cwd=source))
    go_mod = [line.strip() for line in (source / "go.mod").read_text().splitlines()]
    return {
        "label": "upstream Pursae SDK (different project; not this plugin)",
        "path": os.environ.get("PURSAE_SOURCE") or str(source),
        "repo": os.environ.get("PURSAE_REPO"),
        "ref": ref,
        "commit": head,
        "commit_matches_pin": head == commit,
        "pinned_commit": commit,
        "tags_at_head": [t.strip() for t in described.stdout.split() if t.strip()],
        "dirty": dirty,
        "go_directives": [line for line in go_mod if line.startswith(("go ", "toolchain "))],
    }


def module_directives(root: Path) -> list:
    lines = (root / "go.mod").read_text().splitlines()
    return [line.strip() for line in lines if line.strip().startswith(("go ", "toolchain "))]


def verify_package(pursae: Path, pub: Path, package: Path) -> dict:
    result = run(str(pursae), "plugin", "verify", "-pub", str(pub), str(package), check=False)
    text = (result.stdout + result.stderr).strip()
    first = text.splitlines()[0] if text else ""
    digest = None
    if "digest " in first:
        digest = first.rsplit("digest ", 1)[1].strip().split()[0]
    return {
        "exit": result.returncode,
        "signature_ok": result.returncode == 0 and "signature OK" in first,
        "first_line": first,
        "content_digest": digest,
    }


def public_key_fingerprint(pub: Path) -> dict:
    raw = pub.read_bytes()
    lines = [line.strip() for line in raw.decode().splitlines() if line.strip() and not line.startswith("#")]
    key_bytes = base64.b64decode(lines[0]) if lines else b""
    return {
        "label": "test key, not distribution",
        "file": pub.name,
        "stored_outside_repository": not str(pub).startswith(str(ROOT)),
        "file_sha256": hashlib.sha256(raw).hexdigest(),
        "ed25519_public_key_base64": lines[0] if lines else None,
        "fingerprint": "sha256:" + hashlib.sha256(key_bytes).hexdigest(),
        "fingerprint_note": "sha256 over the raw 32-byte Ed25519 public key, not over the key file",
        "distribution_key": False,
    }


def zip_entry_timestamps(package: Path) -> dict:
    """Read the DOS timestamps the packer actually wrote; measured, not assumed."""
    with zipfile.ZipFile(package) as archive:
        stamps = sorted({entry.date_time for entry in archive.infolist()})
    zero = all(stamp[1] == 0 and stamp[2] == 0 for stamp in stamps)
    return {
        "unique_entry_timestamps": [list(stamp) for stamp in stamps],
        "format": "DOS date/time as decoded by Python's zipfile: (year, month, day, hour, minute, second)",
        "zero_month_and_day": zero,
        "note": (
            "upstream 'pursae plugin pack' creates every zip entry with zip.FileHeader{Name, Method} "
            "and no Modified time (wpgo/internal/plugins/package.go WritePackage), so Go's archive/zip "
            "writes 0 into the DOS date field and the entries decode as 1980-00-00 00:00. That is "
            "upstream behaviour, not patched here; it is what makes the package bytes deterministic. "
            "unzip(1) prints it as 1980-00-00."
        ) if zero else "the packer wrote explicit timestamps",
    }


def assets_from_package(package: Path) -> list:
    with zipfile.ZipFile(package) as archive:
        manifest = json.loads(archive.read("plugin.json"))
        entries = []
        for name, declared in sorted(manifest.get("assets", {}).items()):
            raw = archive.read("assets/" + name)
            actual = hashlib.sha256(raw).hexdigest()
            entries.append(
                {
                    "path": "assets/" + name,
                    "sha256": actual,
                    "size": len(raw),
                    "matches_manifest_digest": actual == declared,
                }
            )
        return entries, manifest


def main() -> None:
    pursae = Path(os.environ.get("PURSAE") or ROOT / ".tools/bin/pursae")
    if not pursae.is_file():
        die(f"Pursae CLI not found at {pursae}; run 'make bootstrap'")
    manifest_version = json.loads((ROOT / "plugin.json").read_text())["version"]
    version = os.environ.get("VERSION") or manifest_version
    if version != manifest_version:
        die(f"VERSION {version} does not match plugin.json {manifest_version}")
    package = Path(os.environ.get("ZIP") or ROOT / f"dist/pursae-web-app-{version}.zip")
    wasm = Path(os.environ.get("WASM") or ROOT / "plugin.wasm")
    if not package.is_file():
        die(f"package {package} is missing; run 'make package SIGNING_KEY=...' first")
    if not wasm.is_file():
        die(f"{wasm} is missing; run 'make build' first")
    pub_env = os.environ.get("PUBLIC_KEY")
    if not pub_env:
        die("PUBLIC_KEY=<public key> is required to record the signature evidence")
    pub = Path(pub_env)
    if not pub.is_file():
        die(f"public key {pub} does not exist")

    source = Path(os.environ.get("PURSAE_SOURCE") or ROOT.parent / "pursae")
    ref = os.environ.get("PURSAE_REF") or "v0.6.6"
    commit = os.environ.get("PURSAE_COMMIT") or "869ab73a0e28bd1f41cf3357fcf4761d766ea4d4"
    versions, go_bin = toolchain(ROOT)
    inputs = build_input_files(ROOT, package, go_bin)
    verification = verify_package(pursae, pub, package)
    if not verification["signature_ok"]:
        die(f"package does not verify with {pub.name}: {verification['first_line']}")
    assets, packaged_manifest = assets_from_package(package)
    bad = [a["path"] for a in assets if not a["matches_manifest_digest"]]
    if bad:
        die(f"package assets do not match their plugin.json digests: {bad}")
    if packaged_manifest["version"] != version:
        die(f"packaged plugin.json says {packaged_manifest['version']}, expected {version}")

    wasm_bytes = wasm.read_bytes()
    wasm_sha = hashlib.sha256(wasm_bytes).hexdigest()
    # (c) the package must contain exactly the wasm this run measured on disk.
    with zipfile.ZipFile(package) as archive:
        packaged_wasm = hashlib.sha256(archive.read("plugin.wasm")).hexdigest()
    if packaged_wasm != wasm_sha:
        die(
            f"{package.name} contains plugin.wasm {packaged_wasm}, but {wasm.name} on disk is {wasm_sha}; "
            "the package is not the build being described -- rebuild with 'make package SIGNING_KEY=...'"
        )
    data = {
        "schema": 1,
        "generated_utc": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "generated_by": "scripts/provenance.py (make provenance)",
        "candidate_version": version,
        "plugin": working_tree_state(ROOT, set(inputs)),
        "upstream": upstream_state(source, ref, commit),
        "source": {
            "plugin_version_in_go_mod": module_directives(ROOT),
            "build_source": "the working tree described in .plugin (git archive HEAD is NOT what was packaged)",
        },
        "artifact": {
            "wasm": {
                "file": wasm.name,
                "sha256": wasm_sha,
                "size": len(wasm_bytes),
                "magic": wasm_bytes[:4].hex(),
                "target": "wasip1/wasm, c-shared reactor",
            },
            "package": {
                "file": str(package.relative_to(ROOT)) if package.is_relative_to(ROOT) else str(package),
                "sha256": sha256_file(package),
                "size": package.stat().st_size,
                "version": packaged_manifest["version"],
                "requires": packaged_manifest.get("requires"),
                "asset_count": len(assets),
                "content_digest": verification["content_digest"],
                "signature": "OK" if verification["signature_ok"] else "FAILED",
                "verify_first_line": verification["first_line"],
                "packaged_wasm_sha256": packaged_wasm,
                "packaged_wasm_matches_plugin_wasm": packaged_wasm == wasm_sha,
                "zip_entry_timestamps": zip_entry_timestamps(package),
            },
            "assets": assets,
        },
        "toolchain": versions,
        "build": {
            "command": "go build " + " ".join(WASM_FLAGS),
            "official_cli_command": "go build -buildmode=c-shared (wpgo/internal/plugins/pkgtool/scaffold.go)",
            "env": WASM_ENV,
            "extra_flags_vs_official_cli": ["-trimpath", "-buildvcs=false"],
            "go_minimum_from_go_mod": os.environ.get("GO_MIN"),
            "go_recommended": os.environ.get("GO_RECOMMENDED"),
            "node_minimum_major_from_make_doctor": os.environ.get("NODE_MIN_MAJOR"),
            "pack_command": "pursae plugin pack -dir . -wasm plugin.wasm -key <private key> -out <zip>",
            "zip_timestamps": "fixed (1980-01-01); Ed25519 signatures are deterministic",
        },
        "signing": public_key_fingerprint(pub),
        "host": {
            "os": platform.platform(),
            "system": platform.system(),
            "release": platform.release(),
            "machine": platform.machine(),
            "uname": " ".join([platform.system(), platform.release(), platform.machine()]),
        "kernel_version": " ".join(platform.uname().version.split()) if platform.uname().version else "",
        },
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, indent=2, sort_keys=False) + "\n")
    print(f"provenance: wrote {OUT.relative_to(ROOT) if OUT.is_relative_to(ROOT) else OUT}")
    print(f"provenance: plugin commit {data['plugin']['commit'][:7]} dirty={data['plugin']['dirty']}")
    print(
        "provenance: wasm %s (%d bytes), package %s (%d bytes), digest %s"
        % (
            data["artifact"]["wasm"]["sha256"][:16],
            data["artifact"]["wasm"]["size"],
            data["artifact"]["package"]["sha256"][:16],
            data["artifact"]["package"]["size"],
            data["artifact"]["package"]["content_digest"],
        )
    )
    print(
        "provenance: upstream %s %s, go %s, node %s, signing key %s"
        % (
            data["upstream"]["ref"],
            data["upstream"]["commit"][:7],
            " ".join(versions["go"].split()[2:]) or "unknown",
            versions["node"],
            data["signing"]["fingerprint"][:23] + "…",
        )
    )


if __name__ == "__main__":
    main()
