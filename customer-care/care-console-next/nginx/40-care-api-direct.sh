#!/bin/sh
# Owner: Customer Care team (Care Console 2.0 squad).
# Runs at container start (nginx /docker-entrypoint.d). Optional, for the demo with no gateway:
#   CARE_API_DIRECT_URL=https://<host>   the console calls the Care API at <host>/care/api/ directly from the browser.
# This script then writes care-api-direct.inc (included in the server block of default.conf):
#   - /care/next/config.js: { apiBase: "<host>/care/api/", auth: "token" } (the console signs in for a bearer token,
#     because the browser does not send the session cookie to another origin)
#   - the CSP connect-src: 'self' and the origin of <host>
#   - "/" redirects to /care/next/
# This server does not forward any API call. Without the variable, the file is empty: the console uses /care/api/
# on its own origin (the gateway sends it to care-bff). The URL is never printed.
set -eu
dir=/etc/nginx/conf.d/edge
out="$dir/care-api-direct.inc"
mkdir -p "$dir"
: > "$out"
url="${CARE_API_DIRECT_URL:-}"
[ -n "$url" ] || exit 0
url="${url%/}"
# Only a plain http(s) origin with an optional path: no quote, space, "$", ";" or brace can reach the nginx file.
if ! printf '%s' "$url" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9._~/-]*)?$'; then
  echo "40-care-api-direct: CARE_API_DIRECT_URL is not a plain http(s) URL" >&2
  exit 1
fi
origin=$(printf '%s' "$url" | sed -E 's#^(https?://[^/]+).*$#\1#')
cat > "$out" <<EOF2
# Written by 40-care-api-direct.sh: no gateway. The console calls the Care API on another origin with a token.
set \$care_connect_src "'self' $origin";

location = /care/next/config.js {
    default_type application/javascript;
    include /etc/nginx/snippets/security-headers.conf;
    add_header Cache-Control "no-store" always;
    return 200 'window.__CARE_CONFIG__ = {"apiBase":"$url/care/api/","auth":"token"};\n';
}

location = / {
    return 302 /care/next/;
}
EOF2
echo "40-care-api-direct: the console calls the Care API directly (no gateway)"
