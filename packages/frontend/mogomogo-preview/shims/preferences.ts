/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { reactive } from 'vue';

// プレビューの「アニメーション」スイッチから切り替える
export const prefer = {
	s: reactive({
		animation: true,
	}),
};
