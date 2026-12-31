/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// `honiplug-test/screen`: what the tests of a plugin in `test/screen` can use. They are outside this package

import { render } from '@testing-library/vue';
import { openScreen } from 'honiplug-kit/places/screen.js';
import { vi } from 'vitest';
import { effectScope, reactive, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import type { Host, Notice, Setup, StreamHandlers } from 'honiplug-kit/plugin.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { themeManager } from '@/theme.js';

export { cleanup, fireEvent, waitFor, within } from '@testing-library/vue';
export { hideAllTips, resetAllTips } from '@/tips.js';
export { i18n } from '@/i18n.js';
export { withHost } from 'honiplug-kit/use-host.js';
export type { Host, Notice } from 'honiplug-kit/plugin.js';

type Params = Record<string, unknown>;
export type Answer = (params: Params) => unknown;

/** What the server and the client are to the plugin */
export type Around = {
	id: string;
	title: string;
	user: object | null;
	policies?: Params;
	settings?: Params;
	/** By endpoint. Changing one later changes the answer */
	answers?: Record<string, Answer>;
	t: Host['t'];
};

export function createFakeHost({ id, title, user, policies = {}, settings = {}, answers = {}, t }: Around) {
	const allowed = reactive({ ...policies });
	const kept = reactive({ ...settings });
	const channels: Record<string, Record<string, (body?: unknown) => void>> = {};
	const stops: (() => void)[] = [];

	const host = {
		id,
		title,
		user,
		policy: (name: string) => allowed[name],
		t,
		settings: kept,
		onChange: (callback: () => void) => { stops.push(watch([allowed, kept], () => callback())); },
		api: vi.fn(async (endpoint: string, params: Params = {}) => answers[endpoint]?.(params) ?? null),
		pollingIntervalInMs: null,
		stream: (channel: string, handlers: StreamHandlers) => {
			channels[channel] = handlers as typeof channels[string];
			return () => { delete channels[channel]; };
		},
		assetUrl: (name: string) => `/${name}`,
		claimAchievement: vi.fn(),
		navigate: vi.fn(),
		toast: vi.fn(),
		alert: vi.fn(async () => {}),
		confirm: vi.fn(async () => true),
		notify: vi.fn(async (_notice: Notice) => true),
		closeNotice: vi.fn(),
		onStop: (callback: () => void) => { stops.push(callback); },
	};

	return {
		host: host as unknown as Host & typeof host,
		answers,
		allowed,
		channels,
		stop: () => stops.splice(0).forEach(callback => callback()),
		/** What was sent to an endpoint */
		sent: (endpoint: string) => host.api.mock.calls.filter(([name]) => name === endpoint).map(([, params]) => params),
	};
}

type Place = 'timelineButton' | 'settings' | 'persistent' | 'avatar' | 'userHeader' | 'userPopup' | 'adminUser' | `pages:${string}` | `widgets:${string}`;

/** Starts a plugin and draws its places with the real kit, as the client does */
export async function openPlugin(setup: Setup, { host, stop }: Pick<ReturnType<typeof createFakeHost>, 'host' | 'stop'>) {
	vi.spyOn(themeManager, 'currentCompiledTheme', 'get').mockReturnValue({ panel: '#fff' });
	const scope = effectScope();
	const screen = await setup(host);
	const slots = screen == null ? {} : scope.run(() => openScreen(screen, host))!;

	return {
		stop: () => {
			stop();
			scope.stop();
		},
		/** @param user For the places at a user */
		draw(place: Place, user?: Misskey.entities.UserLite) {
			const [, kind, name] = /^(pages|widgets):(.+)$/.exec(place) ?? [];
			const component = kind == null ? slots[place as 'settings'] : slots[kind as 'pages' | 'widgets']?.[name];
			return component == null ? null : render(component, { props: user == null ? {} : { user }, global: { components, directives } as object });
		},
	};
}
