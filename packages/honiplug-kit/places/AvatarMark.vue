<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- An emoji that flies from an avatar, swaying. When the user wants nothing to move, one is at the top right -->
<template>
<div :class="$style.root" aria-hidden="true">
	<template v-if="prefer.s.animation">
		<span
			v-for="(motion, i) in motions"
			:key="i"
			:class="$style.flying"
			:style="{
				'--start': `${motion.start * 42}cqw`,
				'--lift': `${(1 - motion.start ** 2) * 18}cqh`,
				'--x': `${motion.x}em`,
				'--sway': `${motion.sway}em`,
				'--rotate': `${motion.rotate}deg`,
				'--size': motion.size,
				animationDelay: `${DURATION_SEC / COUNT * i}s`,
				animationDuration: `${DURATION_SEC}s`,
			}"
			@animationiteration="respawn(i)"
		><img :class="$style.emoji" :src="url" alt="" decoding="async" draggable="false"></span>
	</template>
	<span v-else :class="$style.badge"><img :class="$style.emoji" :src="url" alt="" decoding="async" draggable="false"></span>
</div>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import { char2twemojiFilePath } from '@@/js/emoji-base.js';
import { pickMotion } from './mark-motion.js';
import type { MarkMotion } from './mark-motion.js';
import { prefer } from '@/preferences.js';

const props = defineProps<{
	emoji: string;
}>();

const url = computed(() => char2twemojiFilePath(props.emoji));

/** Each is seen for most of its round, so that there are always one or two */
const COUNT = 2;
/** The same for all, so that they keep their order */
const DURATION_SEC = 3.6;

let last: number | null = null;

function spawn(): MarkMotion {
	const motion = pickMotion(last);
	last = motion.start;
	return motion;
}

const motions = ref(Array.from({ length: COUNT }, spawn));

function respawn(i: number): void {
	motions.value[i] = spawn();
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

.flying,
.badge {
	position: absolute;
	line-height: 1;
	// Does not stop at 20px on a large avatar
	font-size: clamp(8px, 40cqmin, max(20px, 28cqmin));
}

.flying {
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
	.flying {
		display: none;
	}
}
</style>
