/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ACHIEVEMENT_TYPES } from '@/models/UserProfile.js';

export const packedAchievementNameSchema = {
	anyOf: [
		{ type: 'string', enum: ACHIEVEMENT_TYPES },
		// `<plugin id>:<name>`, the id at most 32 characters. Names of core have no `:`
		{ type: 'string', pattern: '^(?=[^:]{1,32}:)[a-z][a-z0-9]*(-[a-z0-9]+)*:[A-Za-z][A-Za-z0-9-]{0,63}$' },
	],
	optional: false,
} as const;

export const packedAchievementSchema = {
	type: 'object',
	properties: {
		name: {
			ref: 'AchievementName',
		},
		unlockedAt: {
			type: 'number',
			optional: false,
		},
	},
} as const;
