import frontend from '../../packages/frontend/eslint.config.js';

// The screens of plugins are written as the client is
export default frontend.map(config => ({
	...config,
	...(config.files == null ? {} : { files: config.files.map(pattern => typeof pattern === 'string' ? pattern.replace(/^src\//, 'plugins/*/{screen,test/screen}/') : pattern) }),
	...(config.languageOptions?.parserOptions?.project == null ? {} : {
		languageOptions: {
			...config.languageOptions,
			parserOptions: { ...config.languageOptions.parserOptions, project: ['./tsconfig.screen.json'], tsconfigRootDir: import.meta.dirname },
		},
	}),
}));
