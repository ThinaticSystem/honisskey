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
				'--mogomogo-x': `${note.x}em`,
				'--mogomogo-sway': `${note.sway}em`,
				'--mogomogo-rotate': `${note.rotate}deg`,
				'--mogomogo-size': `${note.size}`,
				animationDelay: `${note.delay}s`,
				animationDuration: `${note.duration}s`,
			}"
		><MkEmoji :class="$style.emoji" emoji="🎶"/></span>
	</template>
	<span v-else :class="$style.badge"><MkEmoji :class="$style.emoji" emoji="🎶"/></span>
</div>
</template>

<script lang="ts" setup>
import { prefer } from '@/preferences.js';

const props = withDefaults(defineProps<{
	/** 同時に舞う音符の数 */
	count?: number;
}>(), {
	count: 5,
});

const animation = prefer.s.animation;

// 音符ごとに少しずつ違う動きにする（描画ごとに変わらないよう、生成時に一度だけ決める）
const DURATION = 3.2;
const notes = Array.from({ length: props.count }, (_, index) => {
	const side = index % 2 === 0 ? 1 : -1;
	return {
		index,
		// 横方向に飛び散る距離 (em)
		x: side * (0.6 + Math.random() * 1.2),
		// ゆらゆらの振れ幅 (em)
		sway: 0.15 + Math.random() * 0.3,
		rotate: side * (10 + Math.random() * 25),
		size: 0.75 + Math.random() * 0.5,
		delay: (DURATION / props.count) * index + Math.random() * 0.4,
		duration: DURATION + Math.random() * 1.2,
	};
});
</script>

<style lang="scss" module>
.root {
	position: absolute;
	inset: 0;
	z-index: 3;
	pointer-events: none;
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
	top: 25%;
	left: 50%;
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
