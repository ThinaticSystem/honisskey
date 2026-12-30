/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The modules that a plugin shares with the client, so that there is one copy of each. A lazy chunk

import * as vue from 'vue';
import * as msie from 'msie';
import * as msieZod from 'msie/schema/zod.js';
import * as zod from 'zod';
import { lang } from '@@/js/config.js';
import * as kit from './index.js';

// Says in the language of the user what is wrong with an input
zod.config(lang.startsWith('ja') ? zod.locales.ja() : zod.locales.en());

export const shared = {
	'vue': vue,
	'msie': msie,
	'msie/schema/zod.js': msieZod,
	'zod': zod,
	'honiplug-kit': kit,
};
