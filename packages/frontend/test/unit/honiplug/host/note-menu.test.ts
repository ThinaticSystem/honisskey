/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeAll, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import { addNoteMenuProvider, noteMenuItems } from '@/honiplug/host/note-menu.js';
import { i18n } from '@/i18n.js';

const note = { id: 'n' } as Misskey.entities.Note;
const entry = (text: string) => ({ text, action: () => {} });

describe('items that plugins add to the note menu', () => {
	beforeAll(() => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		addNoteMenuProvider(() => [entry('first'), Promise.resolve(entry('second'))]);
		addNoteMenuProvider(() => {
			throw new Error('broken');
		});
		addNoteMenuProvider(() => [Promise.reject(new Error('failed later')), entry('third')]);
	});

	test('are all of them, and one failing does not remove the others', async () => {
		const items = await Promise.all(noteMenuItems(note, Promise.resolve({})));

		expect(items.map(item => 'text' in item! ? item.text : null)).toEqual(['first', 'second', i18n.ts.unavailable, 'third']);
		expect(items[2]).toEqual({ type: 'label', text: i18n.ts.unavailable });
	});
});
