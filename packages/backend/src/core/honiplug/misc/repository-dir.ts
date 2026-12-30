/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The directory with `packages` in it, above this file */
export function repositoryDir(): string {
	let dir = dirname(fileURLToPath(import.meta.url));
	while (!fs.existsSync(resolve(dir, 'packages'))) {
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}

	return dir;
}
