/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { FormRequirement, ThingRequirement } from 'msie/adapter/dom.contract.js';

/** What this user can never do is not shown. What cannot be done now is shown with the reason */
export function isOffered(form: FormRequirement): boolean {
	return form.run.refusal?.code !== 'not_permitted';
}

/**
 * The operations to show on a thing. Of those that exclude each other (follow and unfollow), only the one that can
 * be run now, with the same key, so that the focus stays on the button when they change places
 */
export function actionsOf(thing: ThingRequirement): { key: string; form: FormRequirement; }[] {
	return thing.actions.filter(isOffered).flatMap(form => {
		const set = thing.exclusive?.find(({ members }) => members.includes(form.atom));
		if (set == null) return [{ key: form.atom, form }];
		return form.atom === (set.current ?? set.members[0]) ? [{ key: set.key, form }] : [];
	});
}
