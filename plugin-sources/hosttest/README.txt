ホストの確認に使う道具と、試験用プラグイン
e2e の試験は packages/backend/test/e2e/ にあり、pnpm --filter backend test:plugins が流す

  fixtures/                試験用プラグインと、その組み立て（test:plugins と下の道具が使う）
  make-fix-plugins.mjs     zz-plugin-fixes.ts などの e2e が使う試験用プラグインを作る
