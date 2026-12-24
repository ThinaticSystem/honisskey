ホストの試験。host.patch と tests.patch を当てた tree で使う。手順は ../README.md。
  limits-check.mjs        直し 2 の追加の確認（本番 build、合否つき 35 項目）。直す前の版（981d5913b）では 27 項目が落ちる
  fixtures/limitprobe/    limits-check.mjs が使う試験用プラグインの guest（build-limitprobe.mjs で作る）
  zz-plugin-host.ts       直し 1 までの 11 本（直し 2 で、有効化に digest を渡すように変更。期待値は同じ）
  zz-plugin-fixes.ts      直し 1 の回帰試験 12 本（変更なし）
  make-fix-plugins.mjs    zz-plugin-fixes.ts と fix-prod-check.mjs が使う試験用プラグインを作る
  fix-prod-check.mjs      本番 build を再起動しながら観察する（timer・起動・外向き通信・再承認。合否は判定しない）
  zz-dump-meta-i.ts       プラグインなしの meta・i・ロールを書き出し、無改変の土台と比べる
  count-feature-lines.py  本体の固有の行を数える
