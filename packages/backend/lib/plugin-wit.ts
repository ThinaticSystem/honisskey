import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * The sha256 of the interface definition of plugins, put into the build (`_PLUGIN_WIT_SHA256_`): the executor
 * binary says the one it was built with, and the two have to be the same.
 */
export const pluginWitSha256 = (): string => createHash('sha256')
	.update(readFileSync(new URL('../../../plugin-sources/wit/world.wit', import.meta.url)))
	.digest('hex');
