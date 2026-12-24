ホストの試験。host.patch と tests.patch を当てた tree で使う。手順は ../README.md の「ホストの試験」。
  zz-plugin-host.ts       前回からの 11 本（1 か所だけ期待値を変更: 無効のプラグインの利用者設定は NO_SUCH_PLUGIN）
  zz-plugin-fixes.ts      今回の指摘の回帰試験 12 本（直す前の版では 11 本が落ち、R-11 の 1 本は通る）
  make-fix-plugins.mjs    zz-plugin-fixes.ts と fix-prod-check.mjs が使う試験用プラグインを作る
  fix-prod-check.mjs      本番 build を再起動しながら観察する（timer・起動・外向き通信・再承認）
  zz-dump-meta-i.ts       プラグインなしの meta・i・ロールを書き出し、無改変の土台と比べる
  count-feature-lines.py  本体の固有の行を数える
  fixtures/               試験用プラグインの guest
