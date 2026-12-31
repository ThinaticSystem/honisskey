/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { FormRequirement, StateRequirement, ThingRequirement } from 'msie/adapter/dom.contract.js';
import type { Surface } from './use-surface.js';

export type Offered = { key: string; form: FormRequirement; };

/** What this user can never do is not shown. What cannot be done now is shown with the reason */
export function isOffered(form: FormRequirement): boolean {
	return form.run.refusal?.code !== 'not_permitted';
}

/**
 * The operations to show on a thing. Of those that exclude each other (follow and unfollow), only the one that can
 * be run now, with the same key, so that the focus stays on the button when they change places
 */
export function actionsOf(thing: ThingRequirement): Offered[] {
	return thing.actions.filter(isOffered).flatMap(form => {
		const set = thing.exclusive?.find(({ members }) => members.includes(form.atom));
		if (set == null) return [{ key: form.atom, form }];
		return form.atom === (set.current ?? set.members[0]) ? [{ key: set.key, form }] : [];
	});
}

/** Those of the names, in their order: on the thing, or by themselves. Without names, all that are on the thing */
export function operationsOf(surface: Surface, names: string[] | undefined, thing: ThingRequirement | null): Offered[] {
	const actions = thing == null ? [] : actionsOf(thing);
	if (names == null) return actions;

	return names.flatMap(name => {
		if (thing?.actions.some(form => form.atom === name)) return actions.filter(({ form }) => form.atom === name);
		const form = surface.form(name);
		return form != null && isOffered(form) ? [{ key: name, form }] : [];
	});
}

/** The things in a state: those of a list, or the one that it is */
export function thingsOf({ body }: StateRequirement): ThingRequirement[] {
	const contents = body.type === 'list' ? body.items.map(item => item.content.content) : body.type === 'value' ? [body.content] : [];
	return contents.flatMap(content => content.form === 'thing' ? [content.thing] : []);
}

/** Whether an operation takes nothing but a number between two limits */
export function isRange({ fields: [field, ...others] }: FormRequirement): boolean {
	return others.length === 0 && field?.control.form === 'line' && field.control.min != null && field.control.max != null;
}
