/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { app, derived, operation, present, reread, state, weight } from 'msie';
import { fields } from 'msie/schema/zod.js';
import { z } from 'zod';
import { icon, immediate, useHost } from 'honiplug-kit';

export const hello = app('hello', () => {
	const { api, settings, t } = useHost();

	const cheerful = state('cheerful', z.boolean(), { read: () => settings.cheerful });

	const greeting = state('greeting', z.string(), {
		read: async () => {
			const { greeting: text } = await api('hello/greet') as { greeting: string; };
			return settings.cheerful ? `${text}!!` : text;
		},
	});

	const again = operation('again', { changes: [reread(greeting)], run: () => {} });

	const setCheerful = operation('setCheerful', {
		input: derived([cheerful], ([current]) => fields({
			cheerful: z.boolean().meta({ title: t('cheerful'), default: current }),
		})),
		changes: [cheerful, reread(greeting)],
		run: input => { settings.cheerful = input.cheerful; },
	});

	present(greeting, { name: t('greeting') });
	present(again, { name: t('again'), done: t('greeted'), weight: weight.primary, ...icon({ type: 'ti', name: 'reload' }) });
	present(setCheerful, { name: t('cheerful'), ...immediate(true) });
});
