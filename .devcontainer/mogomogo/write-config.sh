#!/bin/bash

# .devcontainer/devcontainer.yml をもとに .config/default.yml を作る
#
# - url: Codespaces の転送先の URL（マイクは HTTPS でないと使えない）
# - mogomogo: devcontainer.yml のまま（Cloudflare Realtime）。App ID と App Secret は、start.sh が Codespaces のシークレットから環境変数で渡す

set -e

if [ -n "$CODESPACE_NAME" ] && [ -n "$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN" ]; then
	URL="https://${CODESPACE_NAME}-3000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}/"
else
	URL="http://127.0.0.1:3000/"
	echo "Codespaces の外なので url は ${URL} にします（マイクは localhost でしか使えません）" >&2
fi

mkdir -p .config
sed "s|^url: .*|url: ${URL}|" .devcontainer/devcontainer.yml > .config/default.yml

echo "url: ${URL}"
