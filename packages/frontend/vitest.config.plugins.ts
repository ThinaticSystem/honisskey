import path from 'node:path';
import { defineConfig, mergeConfig } from 'vitest/config';
import { getConfig } from './vite.config.js';

const plugins = path.resolve(import.meta.dirname, '../../plugin-sources/plugins');
const kit = path.resolve(import.meta.dirname, '../honiplug-kit');

// The screens of plugins, drawn by the real kit. Needs `pnpm --dir plugin-sources/plugins install`
export default mergeConfig(getConfig(), defineConfig({
	plugins: [{
		// What build.mjs replaces with the copies of the client is not installed beside the plugins
		name: 'shared-with-plugins',
		enforce: 'pre',
		async resolveId(source, importer) {
			if (source === 'honiplug-kit') return path.join(kit, 'index.ts');
			if (!importer?.startsWith(plugins) || importer.includes('/node_modules/') || /^[./\0]|^mogomogo\b/.test(source)) return null;
			return this.resolve(source, path.join(kit, 'index.ts'), { skipSelf: true });
		},
	}],
	test: {
		include: [`${plugins}/*/test/*.test.ts`],
		environment: 'happy-dom',
		setupFiles: ['./test/setup.unit.ts'],
		server: { deps: { inline: [/node_modules\/mogomogo/] } },
	},
}));
