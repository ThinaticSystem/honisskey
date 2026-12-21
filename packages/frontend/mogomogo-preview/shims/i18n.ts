/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// locales/ja-JP.yml の文言をビルド時に埋め込んでいる (vite.config.ts)
declare const _MOGOMOGO_PREVIEW_LOCALE_: Record<string, any>;

const ts = _MOGOMOGO_PREVIEW_LOCALE_;

const toTsx = (obj: Record<string, any>): Record<string, any> => Object.fromEntries(Object.entries(obj).map(([key, value]) => [
	key,
	typeof value === 'string'
		? (params: Record<string, unknown>) => value.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? `{${name}}`))
		: toTsx(value),
]));

export const i18n = {
	ts,
	tsx: toTsx(ts),
};
