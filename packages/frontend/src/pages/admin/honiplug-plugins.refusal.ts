/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 管理の画面の操作を、サーバーが断った時の知らせ

import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { asPlainMfm } from '@/utility/as-plain-mfm.js';

export type Refusal = { code?: string; message?: string; info?: { reason?: string; }; };

/** 一覧を取り直せば分かる断りの文。版を添えた要求が、今の版と違う時など */
const staleNotices: Partial<Record<string, string>> = {
	DECLARATION_CHANGED: i18n.ts._honiplug.declarationChanged,
	CONFIG_CHANGED: i18n.ts._honiplug.configChanged,
	PLACEMENT_CHANGED: i18n.ts._honiplug.placementChanged,
	INVALID_PLACEMENT: i18n.ts._honiplug.placementInvalid,
	PLUGIN_NOT_APPROVED: i18n.ts._honiplug.placementNotApproved,
	PLUGIN_ENABLED: i18n.ts._honiplug.deleteDataWhileEnabled,
	NO_SUCH_PLUGIN: i18n.ts._honiplug.noSuchPlugin,
	ORDER_CHANGED: i18n.ts._honiplug.orderChanged,
	INVALID_ORDER: i18n.ts._honiplug.orderInvalid,
};

/** 名前の無い失敗。サーバーの文のまま出す */
export function alertFailure(err: unknown): Promise<void> {
	const { message, info } = err as Refusal;
	return os.alert({ type: 'error', title: i18n.ts.somethingHappened, text: asPlainMfm([message, info?.reason].filter(Boolean).join('\n')) });
}

export function alertRefusal(err: unknown): Promise<void> {
	const stale = staleNotices[(err as Refusal).code ?? ''];
	return stale != null ? os.alert({ type: 'warning', text: stale }) : alertFailure(err);
}
