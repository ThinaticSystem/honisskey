#!/bin/bash

# Codespaces が起動するたびに実行する: Misskey をバックグラウンドで起動する
# ログ: /tmp/misskey.log

set -e

LOG=/tmp/misskey.log

missing=()
[ -z "$MOGOMOGO_CLOUDFLARE_REALTIME_APP_ID" ] && missing+=(MOGOMOGO_CLOUDFLARE_REALTIME_APP_ID)
[ -z "$MOGOMOGO_CLOUDFLARE_REALTIME_APP_TOKEN" ] && missing+=(MOGOMOGO_CLOUDFLARE_REALTIME_APP_TOKEN)
if [ ${#missing[@]} -gt 0 ]; then
	echo "Codespaces のシークレット ${missing[*]} が見つからないので、Misskey を起動しません。" >&2
	echo "GitHub の Settings > Codespaces > Secrets で値を入れて、このリポジトリを選び、Codespace を再起動してください。" >&2
	exit 0
fi

if [ ! -d packages/backend/built ]; then
	echo "まだビルドが終わっていません（作成時のセットアップの完了を待ってください）" >&2
	exit 0
fi

# ブランチを新しくした後に古いサーバーのまま試さないよう、動いていれば止めてから起動する
if pgrep -f '^Misskey \(' >/dev/null; then
	echo "起動中の Misskey を止めています…"
	pkill -f '^Misskey \(' || true
	while pgrep -f '^Misskey \(' >/dev/null; do sleep 1; done
fi

# Codespaces のシークレットの名前はそのままにして、Misskey が読む名前（MISSKEY_ で始まる）で渡す
export MISSKEY_MOGOMOGO_CLOUDFLARE_REALTIME_APP_ID="$MOGOMOGO_CLOUDFLARE_REALTIME_APP_ID"
export MISSKEY_MOGOMOGO_CLOUDFLARE_REALTIME_APP_TOKEN="$MOGOMOGO_CLOUDFLARE_REALTIME_APP_TOKEN"
# ブランチを新しくしたときに DB が古いままにならないよう、マイグレーションしてから起動する
nohup pnpm migrateandstart > "$LOG" 2>&1 &

for _ in $(seq 1 120); do
	if curl -fs -o /dev/null http://127.0.0.1:3000/; then
		echo "Misskey が起動しました: $(grep '^url:' .config/default.yml | cut -d' ' -f2)"
		grep -m1 'Mogomogo is ready\|Mogomogo is unavailable' "$LOG" || true
		exit 0
	fi
	sleep 2
done
echo "起動を確認できませんでした。ログ: ${LOG}" >&2
tail -n 30 "$LOG" >&2
