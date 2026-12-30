ホストの確認に使う道具と、試験用プラグイン
e2e の試験は packages/backend/test/e2e/honiplug/ にあり、pnpm --filter backend test:plugins が流す

  fixtures/                   試験用プラグインと、その組み立て（test:plugins と下の道具が使う）
  make-isolation-plugins.mjs  isolation.ts と、その一部を使う e2e の試験用プラグインを作る
