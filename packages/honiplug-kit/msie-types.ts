/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Makes the type definitions of MSIE in node_modules: pnpm does not run `prepare` of a dependency that is a tarball

import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const msie = join(import.meta.dirname, 'node_modules/msie');
// A copy, as tsc writes nothing for JavaScript below node_modules. Here, so that it finds zod
const stage = mkdtempSync(join(import.meta.dirname, '.msie-types-'));

try {
	for (const part of ['core', 'schema', 'adapter', 'package.json', 'tsconfig.types.json']) {
		cpSync(join(msie, part), join(stage, part), { recursive: true });
	}
	// Their libraries are not installed
	for (const unused of ['schema/arktype.js', 'schema/valibot.js']) rmSync(join(stage, unused));

	const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
	execFileSync(process.execPath, [tsc, '-p', join(stage, 'tsconfig.types.json')], { stdio: 'inherit' });
	cpSync(join(stage, 'types'), join(msie, 'types'), { recursive: true });
} finally {
	rmSync(stage, { recursive: true, force: true });
}
