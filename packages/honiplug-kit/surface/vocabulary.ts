/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a plugin writes in the declaration (MSIE) for the client alone. Another surface, such as a command line, ignores it

import { keyword, vocabulary } from 'msie';
import { z } from 'zod';
import type { Extensions } from 'msie/core/app.js';

const EMOJI = /^\p{Extended_Pictographic}\uFE0F?$/u;

/** As `icon` of the manifest, and an emoji too */
export type Icon =
	| { type: 'ti'; name: string; }
	| { type: 'emoji'; emoji: string; }
	| { type: 'image'; src: string; };

/** Every value in an icon. A picture is a file of the plugin */
const ICON_VALUE = /^([a-z0-9-]+|\p{Extended_Pictographic}\uFE0F?|client\/[\w.\/-]+\.(svg|png|webp))$/u;

const words = vocabulary('misskey', {
	id: 'https://honiplug.invalid/vocabulary/misskey/1',
	keywords: {
		icon: keyword(['operation', 'text', 'integer', 'number', 'boolean', 'choice'], z.partialRecord(z.enum(['type', 'name', 'emoji', 'src']), z.string().regex(ICON_VALUE))),
		immediate: keyword(['operation'], z.literal(true)),
		folder: keyword(['operation'], z.string().regex(/^[a-zA-Z]\w*$/)),
		avatarMark: keyword(['boolean'], z.string().regex(EMOJI)),
	},
});

type Marked = { extensions?: Extensions };

const read = (marked: Marked, word: keyof typeof words): string | null => {
	const found = marked.extensions?.misskey?.[word];
	return typeof found === 'string' ? found : null;
};

/** The icon of an operation or of a field. `present(stop, { name, ...icon({ type: 'ti', name: 'x' }) })` */
export const icon = (given: Icon) => words.icon(given);
export const iconOf = (marked: Marked) => (marked.extensions?.misskey?.icon ?? null) as Icon | null;

/** An operation that runs at each change of its input, without a button: for settings. `...immediate(true)` */
export const immediate = words.immediate;
export const isImmediate = (marked: Marked) => marked.extensions?.misskey?.immediate === true;

/** The input of an operation is in a folder. When it is opened, the operation of this name runs. `...folder('loadDevices')` */
export const folder = words.folder;
export const folderOf = (marked: Marked) => read(marked, 'folder');

/** While this field of a user is true, the emoji flies from the avatar. `z.boolean().meta({ title, ...avatarMark('🎶') })` */
export const avatarMark = words.avatarMark;
export const avatarMarkOf = (marked: Marked) => read(marked, 'avatarMark');
