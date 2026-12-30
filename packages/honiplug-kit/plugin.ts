/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the client and the screen of a plugin agree on

import type { Component } from 'vue';
import type * as Misskey from 'misskey-js';
import type { misskeyApi } from '@/utility/misskey-api.js';

export type Dialog = {
	title?: string;
	text: string;
};

export type Notice = {
	title: string;
	body: string;
	/** A notification with the same tag is replaced */
	tag: string;
	actions?: { action: string; title: string; }[];
	/** Stays, without a sound, until it is closed. Only where a notification can have buttons */
	sticky?: boolean;
	/** The page that a press opens when the tab is gone. Otherwise the first page of the plugin */
	path?: string;
	/** The body was pressed (`null`), or a button */
	onAction?: (action: string | null) => void;
};

export type StreamHandlers = Record<string, (body: any) => void> & {
	/** Entered: what happens from now on arrives. Called again after a reconnection */
	_connected_?: () => void;
	_disconnected_?: () => void;
};

export type Host = {
	id: string;
	/** Reactive */
	user: Misskey.entities.MeDetailed & { token: string; } | null;

	/** The value of a role policy of the plugin, by its own name. Reactive */
	policy: (name: string) => boolean | number | undefined;

	/** A text of `locale.<language>.json`. The key can have dots; `{name}` is replaced with `args.name` */
	t: (key: string, args?: Record<string, string | number>) => string;

	/** The settings of the user for this plugin, with the defaults of `userSettings`. Assign to save. Reactive */
	settings: Record<string, any>;

	/** Sends a request again when the server was too busy to start it */
	api: typeof misskeyApi & ((endpoint: string, params?: Record<string, unknown>) => Promise<any>);

	/** Not null when the user has turned real time off: read again at this interval instead of `stream` */
	pollingIntervalInMs: number | null;

	/** Whether the user wants the user interface to move. Reactive */
	animation: () => boolean;

	/** Joins a channel of the plugin, or `main` for its events to this user. Returns a function that leaves */
	stream: (channel: string, handlers: StreamHandlers) => () => void;

	claimAchievement: (name: string) => void;
	navigate: (path: string) => void;

	//#region Texts are shown as they are, not as MFM
	toast: (text: string) => void;
	alert: (dialog: Dialog) => Promise<void>;
	confirm: (dialog: Dialog & { okText?: string; cancelText?: string; }) => Promise<boolean>;
	//#endregion

	/** A notification of the device. False when it could not be shown. Asks for no permission */
	notify: (notice: Notice) => Promise<boolean>;
	closeNotice: (tag: string) => void;

	/** Called once when the plugin was disabled, revoked or failed to start */
	onStop: (callback: () => void) => void;
};

export type UserSlot = Component<{ user: Misskey.entities.UserLite; }>;

export type Slots = {
	/** By the path in the manifest. The component gets `path`, which can be below it */
	pages?: Record<string, Component>;
	/** By the name in the manifest */
	widgets?: Record<string, Component>;
	/** The content of the window that the button in the header of the timeline opens */
	timelineButton?: Component;
	settings?: Component;
	/** Stays while the user goes from page to page */
	persistent?: Component;

	avatarOverlay?: UserSlot;
	userHeader?: UserSlot;
	userPopup?: UserSlot;
	adminUser?: UserSlot;

	navigation?: { visible: () => boolean; };
};

export type Setup = (host: Host) => Slots | Promise<Slots>;

/** The default export of an entry. `setup` runs once, before anything of the plugin is drawn */
export function definePlugin(setup: Setup): Setup {
	return setup;
}
