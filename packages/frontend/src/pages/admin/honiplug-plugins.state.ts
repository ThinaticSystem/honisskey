/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// admin/plugins/list の 1 件から、行に出す状態を決める（サーバーの problems はまだ 2 種類なので、残りはほかの欄から決める）

import type { Requirement } from './honiplug-plugins.config.js';

export type AdminPlugin = Readonly<{
	name: string;
	/** false は、ファイルが無く、保存したデータだけが残っている。古いサーバーの答えには無い */
	installed?: boolean;
	version: string | null;
	description: string | null;
	icon: string | null;
	client: Readonly<{
		/** 読む時。書いていない側は start */
		load?: Readonly<{ signedIn?: string; signedOut?: string; }>;
		/** alternatives は開ける別の経路、titles は `_manifest.names` の鍵（先頭が既定） */
		pages: readonly Readonly<{ path: string; replace?: boolean; alternatives?: readonly string[]; titles?: readonly string[]; navigation?: Readonly<{ before?: string; }>; }>[];
		widgets?: readonly Readonly<{ name: string; titles?: readonly string[]; }>[];
		/** タイムラインの見出しのボタン（宣言のあるプラグインだけ） */
		timelineButton?: Readonly<{ policies?: readonly string[]; }>;
		uses: readonly string[];
		coreApi: readonly string[];
		fileCount: number;
		totalBytes: number;
	}> | null;
	/** pagePathTaken の path はページの呼び名、as は取ろうとした経路（代わりの経路があるページだけ） */
	problems: readonly Readonly<{ kind: string; path?: string; by?: string; as?: string; }>[];
	texts: Readonly<Record<string, unknown>> | null;
	changedFiles: readonly string[];
	/** 英語の 1 文。無ければ null */
	error: string | null;
	enabled: boolean;
	configured: boolean;
	usable: boolean;
	approval: Readonly<{ status: 'none' | 'approved' | 'changed'; changed: readonly string[]; }> | null;
	declaration: Readonly<{
		endpoints?: readonly Readonly<{ name: string; requireCredential?: boolean; requireModerator?: boolean; requireAdmin?: boolean; }>[];
		userEvents?: readonly Readonly<{ name: string; }>[];
		policies?: readonly Readonly<{ name: string; }>[];
		moderationLogTypes?: readonly string[];
		permissions?: readonly string[];
		secrets?: readonly Readonly<{ path: string; readable?: boolean; }>[];
		/** 実績の名前（宣言のあるプラグインだけ） */
		achievements?: readonly string[];
		componentSha256?: string;
	}> | null;
	declarationDigest: string | null;
	coreEvents: readonly Readonly<{ name: string; receives: string; }>[] | null;
	outbound: readonly Readonly<{ upstream: string; sendsTo: string; secretsSentThere: readonly string[]; }>[] | null;
	afterTurnOff: Readonly<{
		endpoints: readonly Readonly<{ name: string; }>[];
		timers: readonly Readonly<{ name: string; intervalSec: number; }>[];
		events: readonly string[];
	}> | null;
	// 設定の欄が使う物。requirements と configDigest は、古いサーバーの答えには無い
	configSchema?: unknown;
	/** 管理人が変えた値だけ */
	config?: Readonly<Record<string, unknown>> | null;
	requirements?: readonly Requirement[] | null;
	configDigest?: string | null;
	/** 管理者が選んだ経路と名前（いま効く物）。読み込めないプラグインは null */
	placement?: Readonly<{ pages?: Readonly<Record<string, string>>; titles?: Readonly<Record<string, string>>; order?: number; }> | null;
	placementDigest?: string | null;
	/** いまの並び順の印（全部の件に同じ値）。古いサーバーの答えには無い */
	orderDigest?: string;
}>;

export type PluginState = 'removed' | 'invalid' | 'pending' | 'changed' | 'preparing' | 'missingConfig' | 'badConfig' | 'failed' | 'off' | 'running';

const MISSING = 'not set: ';

export function stateOf(plugin: AdminPlugin): PluginState {
	if (plugin.installed === false) return 'removed';
	if (plugin.declaration == null || plugin.approval == null) return 'invalid';
	if (plugin.approval.status === 'none') return 'pending';
	if (plugin.approval.status === 'changed') return 'changed';
	if (plugin.error === 'preparing') return 'preparing';
	if (plugin.error?.startsWith(MISSING)) return 'missingConfig';
	if (plugin.error != null) return plugin.configured ? 'failed' : 'badConfig';
	if (!plugin.enabled) return 'off';
	return plugin.usable ? 'running' : 'failed';
}

/** 保存したデータを消せるのは、ファイルの無いものと、切ってあるもの（入っていて入のものは、サーバーが断る） */
export function canDeleteData(plugin: Pick<AdminPlugin, 'installed' | 'enabled'>): boolean {
	return plugin.installed === false || !plugin.enabled;
}

/**
 * 窓（os.alert・os.confirm）の文は MFM で描かれるので、外から来た文（プラグインの名前・サーバーの文）は <plain> で包んで、文字のまま出す。
 * 中に終わりの印が在っても抜けないように、印の途中で分けて包み直す
 */
export function asPlainMfm(text: string): string {
	return text === '' ? '' : `<plain>${text.replaceAll('</plain>', '<</plain><plain>/plain>')}</plain>`;
}

/** 足りない設定の道筋。requirements の無いサーバーの答えでは、error の「not set: a, b」から読む */
export function missingConfigOf(plugin: Pick<AdminPlugin, 'error' | 'requirements'>): string[] {
	if (plugin.requirements != null) return plugin.requirements.filter(x => x.required && !x.isSet).map(x => x.path);
	return plugin.error?.startsWith(MISSING) ? plugin.error.slice(MISSING.length).split(', ') : [];
}
