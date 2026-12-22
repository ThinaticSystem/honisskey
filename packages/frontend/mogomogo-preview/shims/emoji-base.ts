/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// プレビューには /twemoji が無いので、使う Twemoji だけ同梱する（Twemoji: CC-BY 4.0）
import rabbit from '../../../backend/node_modules/@misskey-dev/emoji-assets/built/twemoji/1f430.svg?url';
import dog from '../../../backend/node_modules/@misskey-dev/emoji-assets/built/twemoji/1f436.svg?url';
import zipper from '../../../backend/node_modules/@misskey-dev/emoji-assets/built/twemoji/1f910.svg?url';

const FILES: Record<string, string> = { '🐰': rabbit, '🐶': dog, '🤐': zipper };

export function char2twemojiFilePath(char: string): string {
	return FILES[char] ?? '';
}
