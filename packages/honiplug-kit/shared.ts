/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the client needs to run plugins, in a lazy chunk: the modules that a plugin shares with it, so that there is
// one copy of each, and the function that draws what a plugin declares

import * as msie from 'msie';
import * as msieZod from 'msie/schema/zod.js';
import * as zod from 'zod';
import { lang } from '@@/js/config.js';
import * as kit from './index.js';

// Says in the language of the user what is wrong with an input
zod.config(lang.startsWith('ja') ? zod.locales.ja() : zod.locales.en());

export const shared = {
	'msie': msie,
	'msie/schema/zod.js': msieZod,
	'zod': zod,
	'honiplug-kit': kit,
};

export { openScreen } from './places/screen.js';
