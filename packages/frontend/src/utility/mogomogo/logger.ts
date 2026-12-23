/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴのエラーの詳細（スタックや cause の連なり、API のエラー情報）を開発者ツールに出す。
 * 画面には種類と簡単な説明だけを出し（errorText）、調べるための情報はここに残す
 */

const PREFIX = '[mogomogo]';

/** 失敗を記録する。何をしていて失敗したかを添える */
export function logMogomogoError(action: string, err: unknown): void {
	console.error(`${PREFIX} Failed to ${action}`, err);
}

/** 失敗したが続けられるもの（キープアライブが一度失敗したなど） */
export function logMogomogoWarning(message: string, err?: unknown): void {
	if (err === undefined) console.warn(`${PREFIX} ${message}`);
	else console.warn(`${PREFIX} ${message}`, err);
}
