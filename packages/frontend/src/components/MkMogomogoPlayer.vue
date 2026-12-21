<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モゴモゴの配信中・聴取中にどのページでも表示する小さなプレイヤー -->
<template>
<div v-if="hosting.status === 'live' || listening.status !== 'idle'" :class="$style.root" class="_acrylic">
	<div v-if="hosting.status === 'live' && $i" :class="$style.row">
		<MkAvatar :class="$style.avatar" :user="$i"/>
		<MkA to="/mogomogo" :class="$style.body">
			<div :class="$style.title">{{ i18n.ts._mogomogo.yourRoom }}</div>
			<div :class="$style.sub"><i class="ti ti-headphones"></i> {{ i18n.tsx._mogomogo.listenersCount({ n: hosting.listenersCount }) }}</div>
		</MkA>
		<button class="_button" :class="[$style.button, $style.danger]" :title="i18n.ts._mogomogo.closeRoom" @click="stopHosting()"><i class="ti ti-player-stop"></i></button>
	</div>

	<div v-if="listening.status !== 'idle' && listening.host" :class="$style.row">
		<MkAvatar :class="$style.avatar" :user="listening.host" link/>
		<div :class="$style.body">
			<div :class="$style.title"><MkUserName :user="listening.host" :nowrap="true"/></div>
			<div v-if="listening.status === 'connecting'" :class="$style.sub">{{ i18n.ts._mogomogo.connecting }}</div>
			<div v-else :class="$style.sub"><i class="ti ti-headphones"></i> {{ i18n.tsx._mogomogo.listenersCount({ n: listening.listenersCount }) }}</div>
		</div>
		<button v-if="listening.needsUserGesture" class="_button" :class="$style.button" :title="i18n.ts._mogomogo.tapToPlay" @click="resumePlayback()"><i class="ti ti-player-play"></i></button>
		<input
			v-else
			:class="$style.volume"
			type="range"
			min="0"
			max="1"
			step="0.01"
			:value="listening.volume"
			:aria-label="i18n.ts._mogomogo.volume"
			@input="ev => setListeningVolume(Number((ev.target as HTMLInputElement).value))"
		>
		<button class="_button" :class="$style.button" :title="i18n.ts._mogomogo.leave" @click="stopListening()"><i class="ti ti-door-exit"></i></button>
	</div>
</div>
</template>

<script lang="ts" setup>
import { watch } from 'vue';
import * as os from '@/os.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { hosting, listening, resumePlayback, setListeningVolume, stopHosting, stopListening } from '@/utility/mogomogo/index.js';

watch(() => listening.endedReason, reason => {
	if (reason === 'roomClosed') os.toast(i18n.ts._mogomogo.roomClosed);
	if (reason === 'connectionFailed') os.toast(i18n.ts._mogomogo.connectionFailed);
});

watch(() => hosting.error, reason => {
	if (reason != null) os.toast(i18n.ts._mogomogo.connectionFailed);
});
</script>

<style lang="scss" module>
.root {
	position: fixed;
	z-index: 3000000;
	left: 16px;
	bottom: calc(16px + env(safe-area-inset-bottom, 0px));
	width: 300px;
	max-width: calc(100vw - 32px);
	padding: 8px 12px;
	border-radius: 16px;
	box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
	display: grid;
	gap: 8px;
}

.row {
	display: flex;
	align-items: center;
	gap: 10px;
}

.avatar {
	width: 36px;
	height: 36px;
	flex-shrink: 0;
}

.body {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	color: inherit;
}

.title {
	font-weight: bold;
	font-size: 0.9em;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.sub {
	font-size: 0.8em;
	opacity: 0.8;
}

.volume {
	width: 64px;
}

.button {
	width: 32px;
	height: 32px;
	border-radius: 100%;
	flex-shrink: 0;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.danger {
	color: var(--MI_THEME-error);
}
</style>
