/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 画面に束ねて配る、プラグイン向けライブラリの中身のライセンスの表示を、1つのファイルにして、画面と一緒に配る

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Plugin } from 'vite';

const FILE_NAME = 'honiplug-licenses.txt';

const sources = path.resolve(import.meta.dirname, '../../../plugin-sources');

/** `from` から読める package の、置き場所 */
function directoryOf(name: string, from: string): string {
	let directory = path.dirname(createRequire(path.join(from, 'package.json')).resolve(name));
	while (!fs.existsSync(path.join(directory, 'package.json')) || JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')).name !== name) {
		const parent = path.dirname(directory);
		if (parent === directory) throw new Error(`package ${name} is not found from ${from}`);
		directory = parent;
	}
	return directory;
}

/** package の名前・版と、LICENSE の全文 */
function noticeOf(directory: string): string {
	const { name, version } = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
	return `${name} ${version}\n\n${fs.readFileSync(path.join(directory, 'LICENSE'), 'utf8').trim()}\n`;
}

export default function pluginHoniplugLicenses(): Plugin {
	return {
		name: 'honiplug-licenses',
		apply: 'build',
		generateBundle() {
			const msie = fs.realpathSync(path.join(sources, 'client/node_modules/msie'));
			const lit = directoryOf('lit', msie);
			const directories = [
				msie,
				directoryOf('zod', path.join(sources, 'client')),
				lit,
				...['lit-html', 'lit-element', '@lit/reactive-element'].map(name => directoryOf(name, lit)),
			];
			this.emitFile({ type: 'asset', fileName: FILE_NAME, source: directories.map(noticeOf).join(`\n${'-'.repeat(72)}\n\n`) });
		},
	};
}
