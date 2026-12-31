/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a plugin writes in the declaration (MSIE) for the client alone. Another surface, such as a command line, ignores it

import { keyword, vocabulary } from 'msie';
import { z } from 'zod';
import type { Extensions } from 'msie/core/app.js';

const EMOJI = /^\p{Extended_Pictographic}\uFE0F?$/u;
const ICON = /^(ti ti-[a-z0-9-]+|\p{Extended_Pictographic}\uFE0F?)$/u;

const words = vocabulary('misskey', {
	id: 'https://honiplug.invalid/vocabulary/misskey/1',
	keywords: {
		icon: keyword(['operation', 'text', 'integer', 'number', 'boolean', 'choice'], z.string().regex(ICON)),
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

/** The icon of an operation or of a field: the class names of an icon, or an emoji. `present(stop, { name, ...icon('ti ti-x') })` */
export const icon = words.icon;
export const iconOf = (marked: Marked) => read(marked, 'icon');

/** An operation that runs at each change of its input, without a button: for settings. `...immediate(true)` */
export const immediate = words.immediate;
export const isImmediate = (marked: Marked) => marked.extensions?.misskey?.immediate === true;

/** The input of an operation is in a folder. When it is opened, the operation of this name runs. `...folder('loadDevices')` */
export const folder = words.folder;
export const folderOf = (marked: Marked) => read(marked, 'folder');

/** While this field of a user is true, the emoji flies from the avatar. `z.boolean().meta({ title, ...avatarMark('🎶') })` */
export const avatarMark = words.avatarMark;
export const avatarMarkOf = (marked: Marked) => read(marked, 'avatarMark');
