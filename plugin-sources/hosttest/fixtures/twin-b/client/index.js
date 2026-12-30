/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const draw = (text) => (container) => {
	const line = document.createElement('p');
	line.textContent = text;
	container.append(line);
	return () => line.remove();
};

export function launch(host) {
	host.page({ path: '/twin', title: 'Twin B', mount: draw('Twin B') });
	host.navigation({ path: '/twin', title: 'Twin B', icon: 'ti ti-clock' });
	host.widget({ name: 'clock', title: 'Clock B', mount: draw('Clock of twin B') });
	// The second item fails later: the items of others and the one before it stay
	host.noteMenu(() => [{ text: 'Twin B', icon: 'ti ti-clock', action: () => {} }, Promise.reject(new Error('Twin B could not make this item'))]);
}
