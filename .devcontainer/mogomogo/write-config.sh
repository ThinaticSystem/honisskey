#!/bin/bash

# .devcontainer/devcontainer.yml をもとに .config/default.yml を作る
#
# - url: Codespaces の転送先の URL（マイクは HTTPS でないと使えない）
# - mogomogo: Cloudflare Realtime を使う。App ID と App Secret は環境変数から読むので、ここには書かない

set -e

if [ -n "$CODESPACE_NAME" ] && [ -n "$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN" ]; then
	URL="https://${CODESPACE_NAME}-3000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}/"
else
	URL="http://127.0.0.1:3000/"
	echo "Codespaces の外なので url は ${URL} にします（マイクは localhost でしか使えません）" >&2
fi

mkdir -p .config
sed "s|^url: .*|url: ${URL}|" .devcontainer/devcontainer.yml > .config/default.yml
cat >> .config/default.yml <<'YAML'

# モゴモゴ（.devcontainer/mogomogo/write-config.sh が追記）
# App ID と App Secret は、start.sh が Codespaces のシークレットから環境変数 MISSKEY_MOGOMOGO_CLOUDFLARE_REALTIME_APP_ID / MISSKEY_MOGOMOGO_CLOUDFLARE_REALTIME_APP_TOKEN に渡す
mogomogo:
  provider: cloudflare-realtime
  iceServers:
    - urls: 'stun:stun.cloudflare.com:3478'
  sessionTimeoutSec: 60
  audio:
    maxBitrate: 256000
YAML

echo "url: ${URL}"
