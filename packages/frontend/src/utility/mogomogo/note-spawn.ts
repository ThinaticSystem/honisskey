/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * 🎶の湧く位置 (-1 〜 1) を選ぶ関数を作る
 *
 * 続けて湧く音符が近い位置から出ると固まって見えるので、
 * 直前に選んだ位置から minGap 以上離れた位置だけを選ぶ
 */
export function createSpawnPicker({ minGap = 0.7, random = Math.random }: { minGap?: number; random?: () => number } = {}): () => number {
	let last: number | null = null;
	return () => {
		let next = random() * 2 - 1;
		if (last != null && Math.abs(next - last) < minGap) {
			// 直前の位置から離れた範囲だけで選び直す
			const prev = last;
			const left = Math.max(0, prev - minGap + 1); // [-1, prev - minGap] の幅
			const right = Math.max(0, 1 - (prev + minGap)); // [prev + minGap, 1] の幅
			const r = random() * (left + right);
			next = r < left ? -1 + r : prev + minGap + (r - left);
		}
		last = next;
		return next;
	};
}
