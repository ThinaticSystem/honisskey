<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モゴモゴ中のアバターから🎶がゆらゆら飛び散るアニメーション -->
<template>
<div :class="[$style.root, { [$style.static]: !animation }]" aria-hidden="true">
	<template v-if="animation">
		<span
			v-for="note in notes"
			:key="note.index"
			:class="$style.note"
			:style="{
				'--mogomogo-start': `${note.start * SPAWN_HALF_WIDTH}cqw`,
				'--mogomogo-lift': `${(1 - note.start ** 2) * SPAWN_LIFT}cqh`,
				'--mogomogo-x': `${note.x}em`,
				'--mogomogo-sway': `${note.sway}em`,
				'--mogomogo-rotate': `${note.rotate}deg`,
				'--mogomogo-size': `${note.size}`,
				animationDelay: `${note.delay}s`,
				animationDuration: `${DURATION}s`,
			}"
			@animationiteration="respawn(note)"
		><MkEmoji :class="$style.emoji" emoji="🎶"/></span>
	</template>
	<span v-else :class="$style.badge"><MkEmoji :class="$style.emoji" emoji="🎶"/></span>
</div>
</template>

<script lang="ts" setup>
import { reactive } from 'vue';
import { prefer } from '@/preferences.js';
import { createSpawnPicker } from '@/utility/mogomogo/note-spawn.js';

const props = withDefaults(defineProps<{
	/** 1周（DURATION 秒）の間に湧く音符の数。見えている時間は1周の8割ほどなので、2 で常に1〜2個（平均1.5個ほど）見える */
	count?: number;
}>(), {
	count: 2,
});

const animation = prefer.s.animation;

/** 1つの音符が湧いてから消えるまでの秒数。全部同じにして、湧く順番を一定に保つ */
const DURATION = 3.6;
/** 湧く位置の横幅の半分（アバターの幅に対する %） */
const SPAWN_HALF_WIDTH = 42;
/** 真ん中ほど上から湧かせて、アバターの丸みに沿わせる（アバターの高さに対する %） */
const SPAWN_LIFT = 18;

type Note = {
	index: number;
	/** 湧く位置 (-1: 左端 〜 1: 右端) */
	start: number;
	/** 横方向に飛び散る距離 (em) */
	x: number;
	/** ゆらゆらの振れ幅 (em) */
	sway: number;
	rotate: number;
	size: number;
	delay: number;
};

// 直前に湧いた音符から離れた位置に湧かせる
const pickStart = createSpawnPicker();

function motion(start: number) {
	// 湧いた側へ外向きに飛び散る（真ん中付近はどちらへも）
	const side = Math.abs(start) < 0.15 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(start);
	return {
		x: side * (0.4 + Math.random() * 1.0),
		sway: 0.15 + Math.random() * 0.3,
		rotate: side * (10 + Math.random() * 25),
		size: 0.75 + Math.random() * 0.5,
	};
}

const notes = reactive<Note[]>(Array.from({ length: props.count }, (_, index) => {
	const start = pickStart();
	return {
		index,
		start,
		...motion(start),
		// 等間隔に湧かせる
		delay: (DURATION / props.count) * index,
	};
}));

/** 1周するたびに、湧く位置と動きを選び直す */
function respawn(note: Note) {
	note.start = pickStart();
	Object.assign(note, motion(note.start));
}
</script>

<style lang="scss" module>
.root {
	position: absolute;
	inset: 0;
	z-index: 3;
	pointer-events: none;
	// 飾りなので、文字として選んだりコピーしたりできないようにする
	user-select: none;
	-webkit-user-select: none;
	container-type: size;
}

// 下から湧いて、左右にゆらゆら揺れながら上へ飛び散って消える
@keyframes mogomogoFloat {
	0% {
		opacity: 0;
		transform: translate(0, 0) rotate(0deg) scale(calc(var(--mogomogo-size) * 0.4));
	}
	15% {
		opacity: 1;
	}
	30% {
		transform: translate(calc(var(--mogomogo-x) * 0.3 + var(--mogomogo-sway)), -0.9em) rotate(calc(var(--mogomogo-rotate) * 0.3)) scale(var(--mogomogo-size));
	}
	55% {
		transform: translate(calc(var(--mogomogo-x) * 0.6 - var(--mogomogo-sway)), -1.8em) rotate(calc(var(--mogomogo-rotate) * -0.4)) scale(var(--mogomogo-size));
	}
	80% {
		opacity: 0.9;
		transform: translate(calc(var(--mogomogo-x) * 0.85 + var(--mogomogo-sway)), -2.6em) rotate(var(--mogomogo-rotate)) scale(var(--mogomogo-size));
	}
	100% {
		opacity: 0;
		transform: translate(var(--mogomogo-x), -3.2em) rotate(calc(var(--mogomogo-rotate) * 0.6)) scale(calc(var(--mogomogo-size) * 0.8));
	}
}

.note,
.badge {
	// アバターの大きさに合わせて音符の大きさを決める
	font-size: clamp(8px, 40cqmin, 20px);
}

.note {
	position: absolute;
	top: calc(30% - var(--mogomogo-lift, 0cqh));
	left: calc(50% + var(--mogomogo-start, 0cqw));
	margin-left: -0.5em;
	line-height: 1;
	opacity: 0;
	animation-name: mogomogoFloat;
	animation-timing-function: ease-out;
	animation-iteration-count: infinite;
	will-change: transform, opacity;
	filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.25));
}

// ユーザーの絵文字スタイル（Twemoji / Fluent / OS）に合わせて MkEmoji で描く
.emoji {
	display: block;
	height: 1em !important;
}

.badge {
	position: absolute;
	top: -0.2em;
	right: -0.2em;
	line-height: 1;
}

@media (prefers-reduced-motion: reduce) {
	.note {
		display: none;
	}
}
</style>
