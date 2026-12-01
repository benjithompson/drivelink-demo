#!/usr/bin/env python3
"""Download the Test Data specs and catalogs again, and build ../generator-functions.md from them.

Usage (from quality-engineering/test-data/blazemeter):
    python3 specs/refresh.py            # download, then build
    python3 specs/refresh.py --build    # build only, from the saved JSON
Auth: the BlazeMeter API key, as for bzm_test_data.py (api-key.json in the repository root, or BZM_API_KEY_FILE).
"""
import datetime
import json
import re
import sys
import urllib.request
from pathlib import Path

SPECS = Path(__file__).resolve().parent
HERE = SPECS.parent
CATALOGS = ["functions", "seedlists", "cardIssuers", "examples"]


def download() -> None:
    sys.path.insert(0, str(HERE))
    import bzm_test_data as b

    for name in CATALOGS:
        (SPECS / f"generator-{name}.json").write_text(json.dumps(b.call("GET", f"{b.TDM}/generator/{name}"), indent=1))
    with urllib.request.urlopen("https://ar.blazemeter.com/api-doc/v3/swagger.json", timeout=60) as r:
        (SPECS / "asset-repository.swagger.json").write_bytes(r.read())
    js = b.call("GET", "https://tdm.blazemeter.com/docs/swagger-ui-init.js", accept="*/*")
    m = re.search(r'"swaggerDoc":\s*(\{.*?\}),\s*\n\s*"customOptions"', js, re.S)
    if not m:
        sys.exit("swaggerDoc not found in swagger-ui-init.js: the page changed")
    (SPECS / "tdm.openapi.json").write_text(json.dumps(json.loads(m.group(1)), indent=1))


def _cell(text: str) -> str:
    return (text or "").replace("|", "\\|").replace("\n", "<br>").strip()


def _code(text: str) -> str:
    return "`" + re.sub(r"\s*\n\s*", " ; ", text or "").replace("|", "\\|").strip() + "`"


def build() -> None:
    load = lambda n: json.loads((SPECS / f"generator-{n}.json").read_text())["result"]
    f, s, c, e = (load(n) for n in CATALOGS)
    day = datetime.date.fromtimestamp((SPECS / "generator-functions.json").stat().st_mtime).isoformat()
    out = [
        "# BlazeMeter Test Data: generator functions and seed lists", "",
        "Owner: Quality Engineering.", "",
        f"This page is made from the live catalog of the TDM API on {day} [M]. The raw JSON is in [specs/](specs/). "
        "Use it to write requirements without the online docs. To refresh it, run `python3 specs/refresh.py` "
        "(see [specs/README.md](specs/README.md)).", "",
        f"Counts: {len(f)} functions, {len(s)} seed lists, {len(c)} card issuers, {len(e)} example models.", "",
        "Rules for requirements: see [api-reference.md](api-reference.md#1-the-model-inside-a-test-v4-test-api). "
        "A requirement is an expression. It can refer to another parameter of the same entity as `${name}`.", "",
        "## Functions", "",
    ]
    for g in sorted({x["group"] for x in f}):
        out += [f"### {g}", "", "| Signature | Returns | What it does | Example |", "| --- | --- | --- | --- |"]
        for x in sorted((x for x in f if x["group"] == g), key=lambda x: x["name"]):
            ex = _code(x["example"]) if x.get("example") else ""
            out.append(f"| {_code(x['function'])} | {_cell(x.get('returns'))} | {_cell(x.get('description'))} | {ex} |")
        out.append("")
    out += [
        "Functions of the group `ai` need an Enterprise plan [D].", "",
        "## Seed lists", "",
        'Use a seed list with `seedlist("<key>")`, `randlov(0, seedlist("<key>"))` or `valueFromSeedlist("<key>", <row>, <column>)`.', "",
        "| Key | What it holds | Columns |", "| --- | --- | --- |",
    ]
    out += [f"| `{x['key']}` | {_cell(x.get('description'))} | {_cell(', '.join(x.get('columnsDescription') or []))} |"
            for x in sorted(s, key=lambda x: x["key"])]
    out += ["", "## Card issuers", "", 'Use with `randCreditCard("<key>")`.', "", "| Key | Name |", "| --- | --- |"]
    out += [f"| `{x['key']}` | {_cell(x.get('name'))} |" for x in sorted(c, key=lambda x: x["key"])]
    out += ["", "## Example models", "",
            "Ready-made sets of requirements. The full requirements are in [specs/generator-examples.json](specs/generator-examples.json).", "",
            "| Name | Tags | Variants |", "| --- | --- | --- |"]
    out += [f"| {_cell(x['name'])} | {', '.join(x.get('tags') or [])} | {_cell(', '.join(v['name'] for v in x.get('variants') or []))} |"
            for x in e]
    (HERE / "generator-functions.md").write_text("\n".join(out) + "\n")


if __name__ == "__main__":
    if "--build" not in sys.argv:
        download()
    build()
