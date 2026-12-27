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
	host.page({ path: '/twin', title: 'Twin A', mount: draw('Twin A') });
	host.widget({ name: 'clock', title: 'Clock A', mount: draw('Clock of twin A') });
}
