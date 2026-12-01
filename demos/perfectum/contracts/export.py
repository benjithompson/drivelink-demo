#!/usr/bin/env python3
"""Write contracts/patient-api.openapi.json from the perfectum-api models (the API is code-first).
Run from demos/perfectum/services:  python3 ../contracts/export.py"""
import json
import pathlib
import sys

sys.path.insert(0, ".")
from app.api import app  # noqa: E402

out = pathlib.Path(__file__).with_name("patient-api.openapi.json")
spec = app.openapi()
spec["info"]["description"] = ("The Patient API of the Perfectum demo under /perfectum/api/v1. Implementations: perfectum-api "
                               "(demos/perfectum/services) and the BlazeMeter virtual service perfectum-patient-api.")
out.write_text(json.dumps(spec, indent=2) + "\n")
print(f"wrote {out} ({len(spec['paths'])} paths)")
