#!/usr/bin/env python3
"""Apply the thresholds of thresholds.yml to a JMeter CSV result file (JTL).

    python3 scripts/check-thresholds.py results/<run>/results.jtl

Rules (the same as the Taurus passfail criteria):
  - p95 of "GET /v1/vehicles/{vin}/status" is 1500 ms or less
  - errors of all requests are 1 % or less
Transaction controller samples are not counted. Exit 0 = pass, 1 = fail, 2 = no data.
"""
from __future__ import annotations

import csv
import math
import sys
from collections import defaultdict

STATUS_LABEL = "GET /v1/vehicles/{vin}/status"
P95_LIMIT_MS = 1500
ERROR_LIMIT_PCT = 1.0


def p95(values: list[int]) -> float:
    ordered = sorted(values)
    return ordered[max(0, math.ceil(0.95 * len(ordered)) - 1)]


def main(path: str) -> int:
    elapsed: dict[str, list[int]] = defaultdict(list)
    errors: dict[str, int] = defaultdict(int)
    with open(path, newline="") as fh:
        for row in csv.DictReader(fh):
            if (row.get("responseMessage") or "").startswith("Number of samples in transaction"):
                continue
            label = row["label"]
            elapsed[label].append(int(row["elapsed"]))
            if row.get("success") != "true":
                errors[label] += 1
    total = sum(len(v) for v in elapsed.values())
    if not total:
        print("No samples in the result file.", file=sys.stderr)
        return 2

    print(f"{'Request':48} {'n':>6} {'err %':>6} {'p95 ms':>7}")
    for label in sorted(elapsed):
        n = len(elapsed[label])
        print(f"{label[:48]:48} {n:6d} {100 * errors[label] / n:6.2f} {p95(elapsed[label]):7.0f}")

    error_pct = 100 * sum(errors.values()) / total
    status_p95 = p95(elapsed[STATUS_LABEL]) if elapsed.get(STATUS_LABEL) else None
    ok = True
    print()
    if status_p95 is None:
        print(f"FAIL  no samples for {STATUS_LABEL!r}")
        ok = False
    else:
        passed = status_p95 <= P95_LIMIT_MS
        ok &= passed
        print(f"{'PASS' if passed else 'FAIL'}  p95 of {STATUS_LABEL} = {status_p95:.0f} ms (limit {P95_LIMIT_MS} ms)")
    passed = error_pct <= ERROR_LIMIT_PCT
    ok &= passed
    print(f"{'PASS' if passed else 'FAIL'}  errors = {error_pct:.2f} % of {total} requests (limit {ERROR_LIMIT_PCT:g} %)")
    return 0 if ok else 1


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        sys.exit(2)
    sys.exit(main(sys.argv[1]))
