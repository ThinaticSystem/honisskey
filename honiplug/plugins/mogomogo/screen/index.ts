/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { h } from 'vue';
import { definePlugin, useSurface } from 'honiplug-kit';
import { mogomogo } from './app.js';
import AvatarNotes from './AvatarNotes.vue';
import BroadcastersWidget from './BroadcastersWidget.vue';
import MogomogoPage from './MogomogoPage.vue';
import MogomogoPlayer from './MogomogoPlayer.vue';
import { createNotifications } from './notifications.js';
import { placeOutline } from './outline.js';
import OwnBroadcast from './OwnBroadcast.vue';
import { provideScreen } from './screen.js';
import { createSession } from './session/session.js';
import SettingsPage from './SettingsPage.vue';
import UserEars from './UserEars.vue';
import UserModeration from './UserModeration.vue';

export default definePlugin(host => {
	// ログインしていない人には、何も出さない
	if (host.user == null) return {};

	const session = createSession(host, elapsedMs => notifications.remind(elapsedMs));
	const notifications = createNotifications(host, session);
	const surface = useSurface(mogomogo({ host, session, askNotificationPermission: notifications.askPermission }), host);
	const inScreen = provideScreen({ host, session, surface });

	placeOutline();

	return {
		pages: { '/mogomogo': inScreen(MogomogoPage) },
		widgets: { broadcasters: inScreen(BroadcastersWidget) },
		timelineButton: inScreen(OwnBroadcast),
		persistent: inScreen(MogomogoPlayer),
		settings: inScreen(SettingsPage),
		navigation: { visible: () => session.canSpeak.value || session.canListen.value },

		avatarOverlay: ({ user }) => session.isMarked(user.id) ? h(AvatarNotes, { animated: host.animation() }) : null,
		userHeader: inScreen(UserEars, { look: 'banner' }),
		userPopup: inScreen(UserEars, { look: 'popup' }),
		adminUser: inScreen(UserModeration),
	};
});
