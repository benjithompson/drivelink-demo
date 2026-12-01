#!/usr/bin/env bash
# Owner: API Platform team.
# Renders the declarative config, checks it, then starts Kong with the entrypoint of the base image.
#   docker run ... drivelink-gateway           start the gateway
#   docker run ... drivelink-gateway check     render and check the config only, then exit
set -euo pipefail

HOME_DIR=/opt/drivelink-gateway
TEMPLATE="${GATEWAY_TEMPLATE:-$HOME_DIR/kong.template.yml}"
export KONG_DECLARATIVE_CONFIG="${KONG_DECLARATIVE_CONFIG:-/tmp/kong.yml}"

luajit "$HOME_DIR/render.lua" "$TEMPLATE" "$KONG_DECLARATIVE_CONFIG"

if [ "${1:-}" = "check" ]; then
  exec kong config parse "$KONG_DECLARATIVE_CONFIG"
fi

exec /docker-entrypoint.sh "$@"
