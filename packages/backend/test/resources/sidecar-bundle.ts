/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Bundles a module of the backend so that a plain Node process of its own can run it: tests end, kill and
// start such processes, which the process of the tests cannot do to itself.

import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';
import { pluginWitSha256 } from '../../lib/plugin-wit.js';

const src = fileURLToPath(new URL('../../src', import.meta.url));

export async function bundle(entry: string, outputFile: string): Promise<string> {
	await build({
		input: `${src}/${entry}`,
		platform: 'node',
		resolve: { alias: { '@': src } },
		transform: { define: { _PLUGIN_WIT_SHA256_: JSON.stringify(pluginWitSha256()) } },
		output: { file: outputFile, format: 'esm' },
	});
	return outputFile;
}
