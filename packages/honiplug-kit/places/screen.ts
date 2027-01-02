/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The places in the client, as components, from what a plugin says that they show

import { computed, h } from 'vue';
import { avatarMarkOf } from '../surface/vocabulary.js';
import { thingsOf } from '../surface/offered.js';
import { useSurface } from '../surface/use-surface.js';
import { withHost } from '../use-host.js';
import AvatarMark from './AvatarMark.vue';
import PartsView from './PartsView.vue';
import PersistentView from './PersistentView.vue';
import SettingsView from './SettingsView.vue';
import UserView from './UserView.vue';
import type { Component } from 'vue';
import type * as Misskey from 'misskey-js';
import type { Host, Part, Screen, UserPart } from '../plugin.js';

type OfUser = (props: { user: Misskey.entities.UserLite; }) => ReturnType<typeof h> | null;

export type Slots = {
	pages?: Record<string, Component>;
	widgets?: Record<string, Component>;
	timelineButton?: Component;
	settings?: Component;
	persistent?: Component;

	avatar?: OfUser;
	userHeader?: OfUser;
	userPopup?: OfUser;
	adminUser?: OfUser;
};

const mapValues = <T, U>(record: Record<string, T>, change: (value: T) => U) => Object.fromEntries(Object.entries(record).map(([key, value]) => [key, change(value)]));

/** Call it in the scope that ends with the plugin */
export function openScreen(screen: Screen, host: Host): Slots {
	const surface = useSurface(withHost(host, () => screen.app(undefined)), host, screen.findUser);
	const { avatar } = screen;

	const parts = (look: { framed?: boolean; padded?: boolean; }) => (given: Part[]) => () => h(PartsView, { surface, parts: given, ...look });
	const atUser = (look: 'header' | 'popup' | 'admin', part: UserPart | undefined): OfUser | undefined =>
		part == null ? undefined : ({ user }) => h(UserView, { surface, user, look, part, me: host.user?.id ?? null, shown: screen.userShown });

	/** The emoji at each avatar. Looked up for every avatar in the client */
	const marks = computed<Map<string, string>>(before => {
		const state = avatar == null ? null : surface.state(avatar);
		const now = new Map((state == null ? [] : thingsOf(state)).flatMap(({ key, content }) => {
			const marked = content.form !== 'pairs' ? null : content.pairs.find(pair => avatarMarkOf(pair) != null && pair.content.form === 'boolean' && pair.content.value);
			return marked == null ? [] : [[key, avatarMarkOf(marked)!]];
		}));
		// The same one while nothing changed, or every avatar would be drawn again at each change of anything
		return before?.size === now.size && [...now].every(([key, emoji]) => before.get(key) === emoji) ? before : now;
	});

	return {
		pages: mapValues(screen.pages ?? {}, parts({ framed: true })),
		widgets: mapValues(screen.widgets ?? {}, parts({ padded: true })),
		timelineButton: screen.timelineButton && parts({})(screen.timelineButton),
		settings: screen.settings && (() => h(SettingsView, { surface, parts: screen.settings! })),
		persistent: screen.persistent && (() => h(PersistentView, { surface, parts: screen.persistent!, name: host.title })),

		avatar: avatar == null ? undefined : ({ user }) => {
			const emoji = marks.value.get(user.id);
			return emoji == null ? null : h(AvatarMark, { emoji });
		},
		userHeader: atUser('header', screen.userHeader),
		userPopup: atUser('popup', screen.userPopup),
		adminUser: atUser('admin', screen.adminUser),
	};
}
