import { defineConfig, mergeConfig } from 'vitest/config';
import { baseConfig } from './vitest.config.js';

/** These need built plugins and variables of their own: `vitest.config.plugin.ts`, run by `scripts/test_plugins.mjs` */
export const PLUGIN_TESTS = ['**/test/e2e/mogomogo.ts', '**/test/e2e/zz-honiplug.ts', '**/test/e2e/zz-plugin-*.ts'];

/** How a file of e2e tests gets its test server */
export const testServerConfig = {
	globalSetup: './built-test/entry.js',
	setupFiles: ['./test/setup.e2e.ts'],
	server: {
		deps: {
			// テスト用サーバのバンドルはViteのmodule runnerを通さずNodeに直接読み込ませる
			external: [/\/built-test\//],
		},
	},
};

export default mergeConfig(
	baseConfig,
	defineConfig({
		test: {
			...testServerConfig,
			include: ['./test/e2e/**/*.ts'],
			exclude: PLUGIN_TESTS,
		},
	}),
);
