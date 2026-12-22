<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モゴモゴの配信中・聴取中にどのページでも表示する小さなプレイヤー -->
<template>
<div v-if="hosting.status === 'live' || listeningRooms.size > 0" :class="[$style.root, { [$style.withSidebar]: !isMobile }]" class="_acrylic">
	<div v-if="hosting.status === 'live' && $i" :class="$style.row">
		<MkAvatar :class="$style.avatar" :user="$i"/>
		<MkA to="/mogomogo" :class="$style.body">
			<div :class="$style.title">{{ i18n.ts._mogomogo.mogomogoing }}</div>
			<div :class="$style.sub" :title="i18n.tsx._mogomogo.listenersCount({ n: hosting.listenersCount })"><i class="ti ti-ear"></i> {{ i18n.tsx._mogomogo.listenersCountShort({ n: hosting.listenersCount }) }}</div>
		</MkA>
		<button class="_button" :class="[$style.button, $style.danger]" :title="i18n.ts._mogomogo.stop" @click="stopHosting()"><i class="ti ti-player-stop"></i></button>
	</div>

	<div v-for="room in listeningRooms.values()" :key="room.host.id" :class="$style.row">
		<MkAvatar :class="$style.avatar" :user="room.host" link/>
		<div :class="$style.body">
			<div :class="$style.title"><MkUserName :user="room.host" :nowrap="true"/></div>
			<div v-if="room.status === 'connecting'" :class="$style.sub">{{ i18n.ts._mogomogo.connecting }}</div>
			<div v-else :class="$style.sub" :title="i18n.tsx._mogomogo.listenersCount({ n: room.listenersCount })"><i class="ti ti-ear"></i> {{ i18n.tsx._mogomogo.listenersCountShort({ n: room.listenersCount }) }}</div>
		</div>
		<button v-if="room.needsUserGesture" class="_button" :class="$style.button" :title="i18n.ts._mogomogo.tapToPlay" @click="resumePlayback()"><i class="ti ti-player-play"></i></button>
		<input
			v-else
			:class="$style.volume"
			type="range"
			min="0"
			max="1"
			step="0.01"
			:value="room.volume"
			:aria-label="i18n.ts._mogomogo.volume"
			@input="ev => setListeningVolume(room.host.id, Number((ev.target as HTMLInputElement).value))"
		>
		<button class="_button" :class="$style.button" :title="i18n.ts._mogomogo.stopListening" :aria-label="i18n.ts._mogomogo.stopListening" @click="stopListening(room.host.id)"><MkMogomogoEars folded/></button>
	</div>
</div>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, ref, watch } from 'vue';
import * as os from '@/os.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { deviceKind } from '@/utility/device-kind.js';
import MkMogomogoEars from '@/components/MkMogomogoEars.vue';
import { hosting, listeningEnded, listeningRooms, resumePlayback, setListeningVolume, stopHosting, stopListening } from '@/utility/mogomogo/index.js';

// スマホ表示ではフッターメニューの上、PC表示では左のナビゲーションを避けて右下に置く
// （判定はui/universal.vueのMOBILE_THRESHOLDに合わせる）
const MOBILE_THRESHOLD = 500;
const isMobile = ref(deviceKind === 'smartphone' || window.innerWidth <= MOBILE_THRESHOLD);
const onResize = () => {
	isMobile.value = deviceKind === 'smartphone' || window.innerWidth <= MOBILE_THRESHOLD;
};
window.addEventListener('resize', onResize, { passive: true });
onBeforeUnmount(() => {
	window.removeEventListener('resize', onResize);
});

watch(listeningEnded, ended => {
	if (ended == null) return;
	const name = ended.host.name ?? ended.host.username;
	os.toast(`${name}: ${ended.reason === 'ended' ? i18n.ts._mogomogo.ended : i18n.ts._mogomogo.connectionFailed}`);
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
	// モバイルのフッターメニューやトーストと重ならないようにする
	bottom: calc(var(--MI-minBottomSpacing, 0px) + 16px);
	width: 300px;
	max-width: calc(100vw - 32px);
	padding: 8px 12px;
	border-radius: 16px;
	box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
	display: grid;
	gap: 8px;
	max-height: calc(100dvh - var(--MI-minBottomSpacing, 0px) - 32px);
	overflow-y: auto;

	&.withSidebar {
		left: auto;
		right: 16px;
		bottom: 16px;
		max-height: calc(100dvh - 32px);
	}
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
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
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
