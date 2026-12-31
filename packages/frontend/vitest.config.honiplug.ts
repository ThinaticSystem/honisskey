import path from 'node:path';
import { defineConfig, mergeConfig } from 'vitest/config';
import { getConfig } from './vite.config.js';

const plugins = path.resolve(import.meta.dirname, '../../honiplug/plugins');
const kit = path.resolve(import.meta.dirname, '../honiplug-kit');

// The screens of plugins, drawn by the real kit
export default mergeConfig(getConfig(), defineConfig({
	plugins: [{
		// What the kit's build.ts replaces with the copies of the client is not installed beside the plugins
		name: 'shared-with-honiplug',
		enforce: 'pre',
		async resolveId(source, importer) {
			if (source === 'honiplug-kit') return path.join(kit, 'index.ts');
			if (source === 'honiplug-test/screen') return path.resolve(import.meta.dirname, 'test/unit-honiplug/harness.ts');
			if (!importer?.startsWith(plugins) || importer.includes('/node_modules/') || /^[./\0]/.test(source)) return null;
			return await this.resolve(source, path.join(kit, 'index.ts'), { skipSelf: true });
		},
	}],
	test: {
		include: [`${plugins}/*/test/screen/*.test.ts`],
		environment: 'happy-dom',
		setupFiles: ['./test/setup.unit.ts'],
		// The libraries of a plugin itself, so that its tests can replace them
		server: { deps: { inline: [/\/honiplug\/plugins\/[^/]+\/node_modules\//] } },
	},
}));
