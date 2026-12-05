#!/usr/bin/env python3
# Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Create a bounded CDN tree from an already verified Pages candidate."""
from __future__ import annotations

import argparse
import hashlib
import json
import posixpath
import re
import shutil
from pathlib import Path


SCHEMA = "dli-cdn-publication/2"
PRIMARY_COURSE = "nemoclaw"
# Course pages load the learner activity runtime from ../activity/ beside each language's course root.
ACTIVITY_ROOT = "activity"
# What a browser loads from a course file, when the reference climbs out of the file's folder:
# element sources, stylesheet links, ES module imports, module-relative URLs, and CSS url().
# Navigation links and CommonJS require() calls inside vendored bundles are not loads.
_CLIMB = r"""((?:\.\./)+[A-Za-z0-9_][^"'`)\s?#]*)"""
_LOAD_REFERENCE = re.compile(
    r"""(?i:\bsrc\s*=\s*["'])""" + _CLIMB
    + r"""|(?i:<link\b[^>]*?\bhref\s*=\s*["'])""" + _CLIMB
    + r"""|\b(?:import|export)\b[^"'`;()]*?\bfrom\s*["']""" + _CLIMB
    + r"""|\bimport\s*\(?\s*["']""" + _CLIMB
    + r"""|\bnew\s+URL\(\s*["']""" + _CLIMB + r"""["']\s*,\s*import\.meta\.url"""
    + r"""|\burl\(\s*["']?""" + _CLIMB,  # CSS url(); case-sensitive so JavaScript's new URL( is not one
)
# A relative link to a bare folder. The CDN origin serves no folder index and answers 403.
_FOLDER_LINK = re.compile(
    r"""(?:\b(?:href|src|action)\s*=\s*["']|\burl=)(?![a-z][a-z0-9+.-]*:|/|#)([^"'#?;>\s]*/)(?=[#?"';>\s])""",
    re.IGNORECASE,
)
_PAGE_SUFFIXES = {".html", ".js", ".mjs", ".css"}


def _copy_tree(source: Path, destination: Path) -> None:
    if not source.is_dir():
        raise ValueError(f"required publication source is missing: {source}")
    for path in source.rglob("*"):
        if path.is_symlink():
            raise ValueError(f"publication source contains a symlink: {path}")
        if path.is_file():
            target = destination / path.relative_to(source)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, target)


def _missing_sibling_roots(output: Path, site_roots: list[str]) -> list[str]:
    """Return site-root folders that published course pages load but the publication lacks.

    Each language's course sits at <site root>/nemoclaw/. A course file that reaches a folder beside
    it (../activity/ today) needs that folder in the same site root, or the page fails on the CDN.
    """
    missing: set[str] = set()
    for site_root in site_roots:
        site = output / site_root if site_root else output
        course = site / PRIMARY_COURSE
        for path in course.rglob("*"):
            if not path.is_file() or path.suffix not in _PAGE_SUFFIXES:
                continue
            directory = path.parent.relative_to(site).as_posix()
            for match in _LOAD_REFERENCE.finditer(path.read_text(encoding="utf-8", errors="replace")):
                reference = next(group for group in match.groups() if group)
                target = posixpath.normpath(posixpath.join(directory, reference))
                if target.startswith("../") or "/" not in target:
                    continue  # above the site root, or a site-root file such as languages.json
                folder = target.split("/", 1)[0]
                if folder != PRIMARY_COURSE and not (site / folder).is_dir():
                    missing.add(posixpath.join(site_root, folder) + "/")
    return sorted(missing)


def _folder_links(output: Path) -> list[str]:
    """Return published pages that link to a bare folder, which the CDN origin refuses."""
    found = []
    for path in sorted(output.rglob("*.html")):
        for match in _FOLDER_LINK.finditer(path.read_text(encoding="utf-8", errors="replace")):
            found.append(f"{path.relative_to(output).as_posix()} -> {match.group(1)}")
    return found


def prepare(candidate: Path, output: Path, plan_path: Path, request: dict[str, object]) -> dict[str, object]:
    languages_path = candidate / "languages.json"
    if not languages_path.is_file():
        raise ValueError("candidate has no languages.json")
    language_manifest = json.loads(languages_path.read_text(encoding="utf-8"))
    available = {item["code"]: item for item in language_manifest.get("languages", [])}
    requested = request.get("languages")
    courses = request.get("courses")
    if not isinstance(requested, list) or not requested or not all(item in available for item in requested):
        raise ValueError("requested language is absent from the reviewed artifact")
    if (
        not isinstance(courses, list) or not courses or len(courses) != len(set(courses))
        or courses != [PRIMARY_COURSE]
    ):
        raise ValueError("requested courses are outside the reviewed publication vocabulary")
    if output.exists():
        shutil.rmtree(output)
    output.mkdir(parents=True)

    english_root = candidate / "web" if (candidate / "web" / PRIMARY_COURSE).is_dir() else candidate
    if "en" in requested:
        # Both trees are relative to a site root. Stable uploads that tree at /course-static/;
        # immutable uploads it at /course-static/<sha>/.
        _copy_tree(english_root / PRIMARY_COURSE, output / PRIMARY_COURSE)
        if (english_root / "shared").is_dir():
            _copy_tree(english_root / "shared", output / "shared")
        if (english_root / ACTIVITY_ROOT).is_dir():
            _copy_tree(english_root / ACTIVITY_ROOT, output / ACTIVITY_ROOT)
    for language in requested:
        if language == "en":
            continue
        _copy_tree(candidate / language / PRIMARY_COURSE, output / language / PRIMARY_COURSE)
        if (candidate / language / ACTIVITY_ROOT).is_dir():
            _copy_tree(candidate / language / ACTIVITY_ROOT, output / language / ACTIVITY_ROOT)
    site_roots = ["" if language == "en" else language for language in requested]
    missing = _missing_sibling_roots(output, site_roots)
    if missing:
        raise ValueError(f"course pages load folders the publication does not carry: {', '.join(missing)}")

    for name in ("LICENSE", "THIRD_PARTY_LICENSES.md", "THIRD-PARTY-NOTICES.md"):
        if (candidate / name).is_file():
            shutil.copy2(candidate / name, output / name)
    # Name the entry file: the CDN origin answers 403 for a bare folder.
    entry = f"{PRIMARY_COURSE}/index.html" if "en" in requested else f"{requested[0]}/{PRIMARY_COURSE}/index.html"
    if not (candidate / "index.html").is_file() or "en" not in requested:
        (output / "index.html").write_text(
            f'<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url={entry}">'
            f'<title>NVIDIA DLI course</title><a href="{entry}">Open the course</a>\n', encoding="utf-8",
        )
    selected_languages = [
        {
            **available[code],
            "url": f"{PRIMARY_COURSE}/" if code == "en" else f"{code}/{PRIMARY_COURSE}/",
        }
        for code in requested
    ]
    (output / "languages.json").write_text(json.dumps({
        "schema": language_manifest.get("schema"), "default": "en" if "en" in requested else requested[0],
        "languages": selected_languages,
        "note": "This manifest lists only languages selected from the reviewed publication artifact.",
    }, indent=2) + "\n", encoding="utf-8")
    if "en" in requested and (candidate / "index.html").is_file():
        shutil.copy2(candidate / "index.html", output / "index.html")
    if (candidate / "branches.json").is_file():
        shutil.copy2(candidate / "branches.json", output / "branches.json")
    folder_links = _folder_links(output)
    if folder_links:
        raise ValueError(f"published pages link to bare folders the CDN refuses: {'; '.join(folder_links[:5])}")

    files = []
    for path in sorted(item for item in output.rglob("*") if item.is_file()):
        rel = path.relative_to(output).as_posix()
        files.append({"path": rel, "bytes": path.stat().st_size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    plan = {
        "schema": SCHEMA,
        "source_ref": request["source_ref"],
        "source_sha": request["source_sha"],
        "source_job_id": request["job_id"],
        "channel": request["channel"],
        "destination": request["destination"],
        "courses": courses,
        "languages": requested,
        "files": files,
    }
    plan_path.parent.mkdir(parents=True, exist_ok=True)
    plan_path.write_text(json.dumps(plan, indent=2) + "\n", encoding="utf-8")
    return plan


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--request", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--plan", required=True)
    args = parser.parse_args()
    try:
        plan = prepare(Path(args.candidate), Path(args.output), Path(args.plan), json.loads(Path(args.request).read_text(encoding="utf-8")))
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"CDN publication preparation: FAIL: {exc}")
        return 1
    print(f"CDN publication preparation: OK files={len(plan['files'])} destination={plan['destination']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
