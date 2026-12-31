/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { definePlugin } from 'honiplug-kit';
import { mogomogo, PAGE } from './app.js';
import { createNotifications } from './notifications.js';
import { createSession } from './session/session.js';

/** 宣言（app.ts）の物を、本体のどこに出すか */
export default definePlugin(host => {
	// ログインしていない人には、何も出さない
	if (host.user == null) return null;

	const session = createSession(host, elapsedMs => notifications.remind(elapsedMs));
	const notifications = createNotifications(host, session);

	const own = { state: 'broadcast', operations: ['selectDevice', 'setChannelMode', 'start', 'stop'] };
	const broadcasters = { state: 'broadcasters', operations: ['prickEars', 'foldEars'] };

	return {
		app: mogomogo({ host, session, notifications }),

		pages: { [PAGE]: ['unavailable', own, broadcasters] },
		widgets: { broadcasters: [broadcasters] },
		timelineButton: [own],
		persistent: [
			{ state: 'onAir', operations: ['stop'], page: PAGE },
			{ state: 'listening', operations: ['resumePlayback', 'setVolume', 'foldEars'] },
		],
		settings: [
			{ state: 'reminder', operations: ['setReminder', 'setReminderInterval'] },
			{ state: 'statusNotification', operations: ['setStatusNotification'] },
		],

		avatar: 'known',
		userHeader: { operations: ['prickEars', 'foldEars'], own: ['openPage'] },
		userPopup: { operations: ['prickEars', 'foldEars'] },
		adminUser: { operations: ['stopAsModerator'] },

		findUser: (_, id) => id === session.me.id ? session.me : session.broadcasters.find(id) ?? session.listening.ears.get(id)?.user,
		// ミュートしている人は一覧に出ないが、利用者の所からは聞ける
		userShown: user => void session.broadcasters.lookUp(user),
	};
});
