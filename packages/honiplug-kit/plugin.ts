/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the client and the screen of a plugin agree on

import { withHost } from './use-host.js';
import type * as Misskey from 'misskey-js';
import type { Definition } from 'msie/core/app.js';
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
	/** The name of the plugin, in the language of the user */
	title: string;
	user: Misskey.entities.MeDetailed & { token: string; } | null;

	/** The value of a role policy of the plugin, by its own name */
	policy: (name: string) => boolean | number | undefined;

	/** A text of `locale.<language>.json`. The key can have dots; `{name}` is replaced with `args.name` */
	t: (key: string, args?: Record<string, string | number>) => string;

	/** The settings of the user for this plugin, with the defaults of `userSettings`. Assign to save */
	settings: Record<string, any>;

	/** Called after `policy` or `settings` have changed. What is shown is read again without it */
	onChange: (callback: () => void) => void;

	/** Sends a request again when the server was too busy to start it */
	api: typeof misskeyApi & ((endpoint: string, params?: Record<string, unknown>) => Promise<any>);

	/** Not null when the user has turned real time off: read again at this interval instead of `stream` */
	pollingIntervalInMs: number | null;

	/** Joins a channel of the plugin, or `main` for its events to this user. Returns a function that leaves */
	stream: (channel: string, handlers: StreamHandlers) => () => void;

	/** The URL of a file of the plugin, such as `client/assets/icon.svg` */
	assetUrl: (name: string) => string;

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

/** What a place shows: a state or an operation of the declaration, by its name */
export type Part = string | {
	state: string;
	/** Which operations go with it, in this order. Otherwise those on the things in it (`ref`) */
	operations?: string[];
	/** The page that a press on its text opens. In `persistent` only */
	page?: string;
};

export type UserPart = {
	/** On the thing `user` that has the id of the user who is shown */
	operations: string[];
	/** For the user themself, instead of `operations` */
	own?: string[];
};

/** The places are those that the manifest can declare. How something looks in each of them is up to the kit */
export type Screen = {
	/** All that the plugin shows and can do, declared with MSIE. It takes nothing: `useHost()` is there for its implementation */
	app: (nothing: undefined) => Definition;

	/** By the path in the manifest */
	pages?: Record<string, Part[]>;
	/** By the name in the manifest */
	widgets?: Record<string, Part[]>;
	/** In the window that the button in the header of the timeline opens */
	timelineButton?: Part[];
	settings?: Part[];
	/** States whose things stay while the user goes from page to page */
	persistent?: Part[];

	/** A state that has things `user` with a field marked with `avatarMark` */
	avatar?: string;
	userHeader?: UserPart;
	userPopup?: UserPart;
	adminUser?: UserPart;

	/** The user of Misskey that a thing is, by the names of MSIE. Those are drawn with their avatar and their name */
	findUser?: (entity: string, id: string) => Misskey.entities.UserLite | null | undefined;
	/** Someone is shown at `userHeader`, `userPopup` or `adminUser` */
	userShown?: (user: Misskey.entities.UserLite) => void;
};

/** What an entry exports, for the client */
export type Setup = (host: Host) => Screen | null | Promise<Screen | null>;

/** The default export of an entry. `setup` runs once, before anything of the plugin is drawn. Null, when there is nothing for this user */
export function definePlugin(setup: () => ReturnType<Setup>): Setup {
	return host => withHost(host, setup);
}
