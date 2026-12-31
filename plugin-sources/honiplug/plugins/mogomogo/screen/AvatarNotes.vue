<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モゴモゴしている人のアバターから、🎶が揺れながら飛ぶ。動きを止める設定では、右上に1つ置く -->
<template>
<div :class="$style.root" aria-hidden="true">
	<template v-if="animated">
		<span
			v-for="(note, i) in notes"
			:key="i"
			:class="$style.note"
			:style="{
				'--start': `${note.start * 42}cqw`,
				'--lift': `${(1 - note.start ** 2) * 18}cqh`,
				'--x': `${note.x}em`,
				'--sway': `${note.sway}em`,
				'--rotate': `${note.rotate}deg`,
				'--size': note.size,
				animationDelay: `${DURATION_SEC / NOTES * i}s`,
				animationDuration: `${DURATION_SEC}s`,
			}"
			@animationiteration="respawn(i)"
		><img :class="$style.emoji" :src="NOTE_URL" alt="" decoding="async" draggable="false"></span>
	</template>
	<span v-else :class="$style.badge"><img :class="$style.emoji" :src="NOTE_URL" alt="" decoding="async" draggable="false"></span>
</div>
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import { pickMotion } from './note-motion.js';
import type { NoteMotion } from './note-motion.js';

defineProps<{
	animated: boolean;
}>();

const NOTE_URL = '/twemoji/1f3b6.svg';
/** 1周の間に湧く数。見えるのは1周の8割ほどなので、いつも1〜2個が見える */
const NOTES = 2;
/** 湧いてから消えるまで。全部同じにして、湧く順を保つ */
const DURATION_SEC = 3.6;

let last: number | null = null;

function spawn(): NoteMotion {
	const motion = pickMotion(last);
	last = motion.start;
	return motion;
}

const notes = ref(Array.from({ length: NOTES }, spawn));

function respawn(i: number): void {
	notes.value[i] = spawn();
}
</script>

<style lang="scss" module>
.root {
	position: absolute;
	inset: 0;
	z-index: 3;
	pointer-events: none;
	user-select: none;
	-webkit-user-select: none;
	container-type: size;
}

@keyframes float {
	0% {
		opacity: 0;
		transform: translate(0, 0) rotate(0deg) scale(calc(var(--size) * 0.4));
	}
	15% {
		opacity: 1;
	}
	30% {
		transform: translate(calc(var(--x) * 0.3 + var(--sway)), -0.9em) rotate(calc(var(--rotate) * 0.3)) scale(var(--size));
	}
	55% {
		transform: translate(calc(var(--x) * 0.6 - var(--sway)), -1.8em) rotate(calc(var(--rotate) * -0.4)) scale(var(--size));
	}
	80% {
		opacity: 0.9;
		transform: translate(calc(var(--x) * 0.85 + var(--sway)), -2.6em) rotate(var(--rotate)) scale(var(--size));
	}
	100% {
		opacity: 0;
		transform: translate(var(--x), -3.2em) rotate(calc(var(--rotate) * 0.6)) scale(calc(var(--size) * 0.8));
	}
}

.note,
.badge {
	position: absolute;
	line-height: 1;
	// 大きいアバターでは、20px で止めずに、アバターに合わせて大きくする
	font-size: clamp(8px, 40cqmin, max(20px, 28cqmin));
}

.note {
	top: calc(30% - var(--lift));
	left: calc(50% + var(--start));
	margin-left: -0.5em;
	opacity: 0;
	animation-name: float;
	animation-timing-function: ease-out;
	animation-iteration-count: infinite;
	will-change: transform, opacity;
	filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.25));
}

.emoji {
	display: block;
	height: 1em;
}

.badge {
	top: -0.2em;
	right: -0.2em;
}

@media (prefers-reduced-motion: reduce) {
	.note {
		display: none;
	}
}
</style>
