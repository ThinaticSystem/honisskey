/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { parseText } from 'msie';
import type { Issue } from 'msie/core/app.js';
import type { FieldRequirement } from 'msie/adapter/dom.contract.js';

/** What was put into the fields of a form, by the key of the field: a boolean, or a text */
export type Drafts = Record<string, unknown>;

export function initialOf(field: FieldRequirement): unknown {
	const { control } = field;
	return (control.form === 'reference' ? control.initial[0] : control.initial) ?? '';
}

export function initialDrafts(fields: readonly FieldRequirement[]): Drafts {
	return Object.fromEntries(fields.map(field => [field.key, initialOf(field)]));
}

/** The input of an operation, and what cannot be read as one */
export function readDrafts(fields: readonly FieldRequirement[], drafts: Drafts): { values: Drafts; issues: Issue[]; } {
	const values: Drafts = {};
	const issues: Issue[] = [];

	for (const field of fields) {
		const draft = drafts[field.key] ?? initialOf(field);

		if (typeof draft !== 'string') {
			values[field.key] = draft;
		} else if (draft === '' && field.shape.kind === 'optional') {
			if (field.required) values[field.key] = null;
		} else if (field.control.form === 'line' && (field.control.input === 'integer' || field.control.input === 'number')) {
			// The schema says what is wrong, as it can be translated
			values[field.key] = draft.trim() === '' ? Number.NaN : Number(draft);
		} else {
			const read = parseText(field.shape, draft);
			if (read.ok) values[field.key] = read.value;
			else issues.push(...read.issues.map(issue => ({ ...issue, path: [field.key, ...issue.path] })));
		}
	}

	return { values, issues };
}
