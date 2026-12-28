/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The smallest screen: one page that shows what the endpoint of the plugin answers.
export function launch(host) {
	host.page({
		path: '/hello',
		title: host.titleOf('/hello') ?? 'Hello',
		mount: (container) => {
			const line = document.createElement('p');
			container.append(line);
			host.api('hello/greet').then(
				({ greeting }) => { line.textContent = greeting; },
				(err) => { line.textContent = err.message; },
			);
			return () => line.remove();
		},
	});
}
