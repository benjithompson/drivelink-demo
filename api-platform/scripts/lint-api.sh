#!/usr/bin/env bash
# Lints the API contract: OpenAPI rules (Spectral), examples against schemas,
# spec/scenario consistency, generated example files up to date, and one example per
# virtual-service request (resolution check).
set -euo pipefail
cd "$(dirname "$0")/.."    # api-platform/
npx --yes @stoplight/spectral-cli@6.17.0 lint contracts/mobile-api/openapi.yaml \
  --ruleset contracts/.spectral.yaml --fail-severity=error
python3 scripts/extract-examples.py --check
# The resolution check belongs to Quality Engineering (the virtual service of this contract).
python3 ../quality-engineering/virtual-services/mobile-api/scripts/check-resolution.py
