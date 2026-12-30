/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const core = path.resolve(import.meta.dirname, '../src');
const kit = path.resolve(import.meta.dirname, '../../honiplug-kit');

/** Components that are in the kit instead of the client are read from there, by the names they had: nothing that uses them changes */
export default function pluginKitComponents(): Plugin {
	return {
		name: 'kit-components',
		enforce: 'pre',
		resolveId(source, importer) {
			if (!source.endsWith('.vue')) return null;
			const from = path.isAbsolute(source) ? source : path.resolve(path.dirname(importer ?? core), source);
			const [root, other] = from.startsWith(core + path.sep) ? [core, kit] : [kit, core];
			const moved = path.join(other, path.relative(root, from));
			return from.startsWith(root + path.sep) && !existsSync(from) && existsSync(moved) ? moved : null;
		},
	};
}
