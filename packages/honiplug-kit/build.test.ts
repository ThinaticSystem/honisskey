/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { buildScreen } from './build.js';

function build(files: Record<string, string>): Promise<void> {
	const dir = mkdtempSync(join(tmpdir(), 'honiplug-kit-'));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

	mkdirSync(join(dir, 'screen'));
	for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, 'screen', name), content);
	return buildScreen(dir, join(dir, 'out'));
}

test.each([
	['vue', { 'index.ts': 'import { h } from \'vue\'; export default h;' }],
	['./Page.vue', { 'index.ts': 'import Page from \'./Page.vue\'; export default Page;', 'Page.vue': '<template><b>Hi</b></template>' }],
	['./page.css', { 'index.ts': 'import \'./page.css\'; export default 1;', 'page.css': 'b { color: red; }' }],
])('a screen cannot import %s', async (name, files) => {
	await expect(build(files)).rejects.toThrow(`A plugin cannot import "${name}"`);
});
