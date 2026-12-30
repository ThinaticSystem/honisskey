/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/** アバターから舞う音符1つの、湧く位置と動き */
export type NoteMotion = {
	/** 湧く位置（-1: 左端 〜 1: 右端） */
	start: number;
	/** 横に飛ぶ距離 (em) */
	x: number;
	/** 揺れの幅 (em) */
	sway: number;
	/** 傾き (deg) */
	rotate: number;
	size: number;
};

/** 続けて湧く音符は、これより離す。近いと、固まって見える */
const MIN_GAP = 0.7;

/** 直前の位置から離れた位置を選ぶ */
export function pickStart(last: number | null, random = Math.random): number {
	const picked = random() * 2 - 1;
	if (last == null || Math.abs(picked - last) >= MIN_GAP) return picked;

	// 直前の位置から離れた、左の残りと右の残りの中で選び直す
	const left = Math.max(0, last - MIN_GAP + 1);
	const right = Math.max(0, 1 - (last + MIN_GAP));
	const position = random() * (left + right);
	return position < left ? position - 1 : last + MIN_GAP + (position - left);
}

/** 湧いた側へ、外向きに飛ばす（真ん中の近くは、どちらへも） */
export function pickMotion(last: number | null): NoteMotion {
	const start = pickStart(last);
	const side = Math.abs(start) < 0.15 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(start);
	return {
		start,
		x: side * (0.4 + Math.random()),
		sway: 0.15 + Math.random() * 0.3,
		rotate: side * (10 + Math.random() * 25),
		size: 0.75 + Math.random() * 0.5,
	};
}
