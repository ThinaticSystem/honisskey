/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { keyword, vocabulary } from 'msie';
import { z } from 'zod';
import type { RunRequirement } from 'msie/adapter/dom.contract.js';

const words = vocabulary('misskey', {
	id: 'https://honiplug.invalid/vocabulary/misskey/1',
	keywords: {
		icon: keyword(['operation'], z.string().regex(/^(ti ti-[a-z0-9-]+|\p{Extended_Pictographic}\uFE0F?)$/u)),
	},
});

/** The icon of an operation, as the class names of an icon or an emoji: `present(stop, { name, ...icon('ti ti-x') })` */
export const icon = words.icon;

export function iconOf(run: RunRequirement): string | null {
	const found = run.extensions?.misskey.icon;
	return typeof found === 'string' ? found : null;
}
