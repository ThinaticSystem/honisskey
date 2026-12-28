ホストの確認に使う道具と、試験用プラグイン
e2e の試験は packages/backend/test/e2e/ にあり、pnpm --filter backend test:plugins が流す

  fixtures/                試験用プラグインと、その組み立て（test:plugins と下の道具が使う）
  make-fix-plugins.mjs     zz-plugin-fixes.ts などの e2e と fix-prod-check.mjs が使う試験用プラグインを作る
  fix-prod-check.mjs       本番の組み立てを再起動しながら観察する（timer・起動・外向き通信・再承認。合否は判定しない）
  limits-check.mjs         大きさや回数の上限を、本番の組み立てで確かめる（合否つき）
  zz-dump-meta-i.ts        プラグインなしの meta・i・ロールを書き出し、無改変の土台と比べる
  count-feature-lines.py   本体に足した行を数える
