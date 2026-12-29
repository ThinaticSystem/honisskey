/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * 窓（os.alert・os.confirm）の文は MFM で描かれるので、外から来た文（プラグインの名前・サーバーの文）は <plain> で包んで、文字のまま出す。
 * 中に終わりの印が在っても抜けないように、印の途中で分けて包み直す
 */
export function asPlainMfm(text: string): string {
	return text === '' ? '' : `<plain>${text.replaceAll('</plain>', '<</plain><plain>/plain>')}</plain>`;
}
