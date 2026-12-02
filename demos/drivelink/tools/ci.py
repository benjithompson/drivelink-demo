#!/usr/bin/env python3
"""ci: the DriveLink commands that start a Perfecto AI suite or the GitHub pipeline.

Owner: Platform Engineering for the DriveLink teams. Standard library and the GitHub CLI (gh). Demo Control runs them
through the "tests" of ../demo.json, and so does the CLI, the same way:

    platform/bin/env run drivelink pat --suite 587     # a Perfecto AI suite: here with a PAT token, else on GitHub
    platform/bin/env run drivelink pipeline            # the "Continuous testing" workflow on main

pat: with PAT_AUTHORIZATION or PAT_API_TOKEN (the manifest reads them from the key files), it runs
mobile/tests/ci/pat_suite.py on this machine. Without them, it starts the workflow "DriveLink · Run tests" (target
perfecto) in the demo-control repository, which holds the workflows of the demos that you start by hand and the
PAT_AUTHORIZATION secret. pipeline starts "Continuous testing" in this repository. A GitHub run is followed to its end.
"""
from __future__ import annotations

import argparse
import calendar
import json
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
MANIFEST = json.loads((HERE.parent / "demo.json").read_text())


def say(t: str) -> None:
    print(t, flush=True)


def fail(t: str) -> None:
    print(f"error: {t}", file=sys.stderr, flush=True)
    sys.exit(1)


def suites() -> dict[str, str]:
    """The Perfecto AI suites of the manifest: id -> name (the options of the "suite" param of the test "pat")."""
    t = next(x for x in MANIFEST["tests"] if x["key"] == "pat")
    p = next(x for x in t["params"] if x["key"] == "suite")
    return {str(o["value"]): o["label"] for o in p["options"]}


def gh(*args: str, capture: bool = False) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(["gh", *args], cwd=REPO, text=True, capture_output=capture)
    except FileNotFoundError:
        fail("The GitHub CLI (gh) is not installed.")


CONTROL_REPO = "benjithompson/demo-control"


def workflow(name: str, fields: dict[str, str], repo: str = "") -> None:
    """Start a workflow on main (of this repository, or of repo), then follow its run to the end. Exit code: that of the run."""
    if gh("auth", "status", capture=True).returncode:
        fail("gh is not signed in: run gh auth login.")
    where = ["-R", repo] if repo else []
    argv = ["workflow", "run", name, "--ref", "main", *where] + [a for k, v in fields.items() for a in ("-f", f"{k}={v}")]
    say("$ gh " + " ".join(argv))
    if gh(*argv).returncode:
        sys.exit(1)
    say("Waiting for GitHub to start the run …")
    for _ in range(12):
        time.sleep(5)
        out = gh("run", "list", "--workflow", name, *where, "--limit", "1", "--json", "databaseId,url,createdAt,event", capture=True).stdout
        runs = json.loads(out or "[]")
        if runs and runs[0].get("event") == "workflow_dispatch" and \
                time.time() - calendar.timegm(time.strptime(runs[0]["createdAt"].replace("Z", ""), "%Y-%m-%dT%H:%M:%S")) < 120:
            say(f"Run: {runs[0]['url']}")
            sys.exit(gh("run", "watch", str(runs[0]["databaseId"]), *where, "--exit-status", "--interval", "20").returncode)
    fail("GitHub did not show the run. Open the Actions page of the repository.")


def cmd_pat(a) -> None:
    names = suites()
    if a.suite not in names:
        fail(f"Unknown suite {a.suite}. Suites: {', '.join(f'{k} ({v})' for k, v in names.items())}")
    if os.environ.get("PAT_AUTHORIZATION") or os.environ.get("PAT_API_TOKEN"):
        say(f"Suite {a.suite} · {names[a.suite]}: on this machine, with the PAT token.")
        sys.exit(subprocess.run([sys.executable, str(REPO / "mobile/tests/ci/pat_suite.py")], cwd=REPO,
                                env={**os.environ, "PAT_SUITE_ID": a.suite}).returncode)
    say(f"Suite {a.suite} · {names[a.suite]}: no PAT token here (pat-api-token.txt or pat-authorization.txt), "
        "so GitHub Actions runs it.")
    workflow("drivelink-run-tests.yml", {"target": "perfecto", "suite": f"{a.suite} · {names[a.suite]}"}, CONTROL_REPO)


def cmd_pipeline(_a) -> None:
    workflow("continuous-testing.yml", {})


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("pat", help="Run a Perfecto AI suite (Autonomous Testing).")
    p.add_argument("--suite", required=True)
    p.set_defaults(fn=cmd_pat)
    sub.add_parser("pipeline", help="Start the Continuous testing workflow and follow it.").set_defaults(fn=cmd_pipeline)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
