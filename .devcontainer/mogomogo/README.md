# モゴモゴを Cloudflare Realtime で試す（GitHub Codespaces）

手元で Misskey を動かさずに、ブラウザだけで本物の SFU（Cloudflare Realtime）を通した音を試すための設定です。
スマートフォンのブラウザからでも操作できます。

## 1. Cloudflare で SFU のアプリを作る

1. Cloudflare のダッシュボードで **Realtime** > **Serverless SFU** を開き、アプリを作る
2. 表示される **App ID** と **App Secret** を控える（App Secret はこのときしか表示されない）

## 2. Codespace を作る

1. 次のリンクを開く（このブランチと、この設定を選んだ状態で作成画面が開く）

   https://codespaces.new/ThinaticSystem/honisskey/tree/feature/mogomogo?devcontainer_path=.devcontainer%2Fmogomogo%2Fdevcontainer.json

   開かないときは、リポジトリの **Code** > **Codespaces** > **New with options** で
   Branch に `feature/mogomogo`、Dev container configuration に `Misskey + モゴモゴ (Cloudflare Realtime)` を選ぶ
2. 作成画面の下の **Recommended secrets** に入れる
   - `MOGOMOGO_CLOUDFLARE_REALTIME_APP_ID`: App ID
   - `MOGOMOGO_CLOUDFLARE_REALTIME_APP_TOKEN`: App Secret

   値は GitHub の Codespaces のシークレットとして保存され、コンテナには環境変数として渡ります。
   ファイルには書き出しません（`.config/default.yml` にも入りません）。
3. **Create codespace** を押す

最初の作成では依存のインストールと Misskey のビルドに時間がかかります。
終わると Misskey が自動で起動し、ターミナルに `Misskey が起動しました: https://…` と出ます。

## 3. 試す

1. **Ports** タブで 3000 番（Misskey）の地球儀アイコンを押して開く
2. 最初に作ったアカウントが管理者になる。2つめのアカウントも作る
3. 1つめのアカウントで **モゴモゴ** を開いて **モゴモゴする**（マイクの許可を求められる）
4. 別の端末か別のブラウザで2つめのアカウントにログインし、1つめの人の **KT(聞き耳を立てる)** を押す

転送先の URL は既定で非公開なので、開くブラウザでも同じ GitHub アカウントにログインしている必要があります。

## うまくいかないとき

- Misskey のログ: `/tmp/misskey.log`
- 起動し直す: `bash .devcontainer/mogomogo/start.sh`
- ブランチを新しくしたあと: `git pull` してから `bash .devcontainer/mogomogo/setup.sh`、続けて `bash .devcontainer/mogomogo/start.sh`
- シークレットを入れ忘れた: GitHub の **Settings** > **Codespaces** > **Secrets** で上の2つを作り、
  このリポジトリを選んでから Codespace を再起動する
- 使い終わったら Codespace を止める（動かしている間は Codespaces の利用時間を使う）
