import frontend from '../frontend/eslint.config.js';

// The components were part of the client, and still are written as such
export default [
	// What Node runs, which `plugin-sources/honiplug/tsconfig.json` checks
	{ ignores: ['build.ts', 'msie-types.ts'] },
	...frontend.map(config => config.files == null ? config : {
		...config,
		files: config.files.map(pattern => typeof pattern === 'string' ? pattern.replace(/^src\//, '') : pattern),
	}),
];
