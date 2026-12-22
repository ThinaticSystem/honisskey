<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モゴモゴの配信中・聴取中にどのページでも表示する小さなプレイヤー -->
<template>
<div v-if="hosting.status === 'live' || listeningRooms.size > 0" ref="rootEl" :class="[$style.root, { [$style.withSidebar]: !isMobile }]" class="_acrylic" role="region" :aria-label="i18n.ts._mogomogo.mogomogo">
	<!-- 自分のモゴモゴは常にいちばん上。聞き耳との間は線で区切る -->
	<div v-if="hosting.status === 'live' && $i" :class="$style.row">
		<MkAvatar :class="$style.avatar" :user="$i"/>
		<MkA to="/mogomogo" :class="$style.body">
			<div :class="$style.title">{{ i18n.ts._mogomogo.mogomogoing }}</div>
			<div :class="$style.sub">
				<span aria-hidden="true"><i class="ti ti-ear"></i> {{ i18n.tsx._mogomogo.listenersCountShort({ n: hosting.listenersCount }) }}</span>
				<span :class="$style.srOnly">{{ i18n.tsx._mogomogo.listenersCount({ n: hosting.listenersCount }) }}</span>
			</div>
		</MkA>
		<button v-tooltip="i18n.ts._mogomogo.stop" class="_button" :class="$style.button" :aria-label="i18n.ts._mogomogo.stop" @click="stopHosting()"><MkMogomogoIcon type="stop"/></button>
	</div>

	<hr v-if="hosting.status === 'live' && $i && listeningRooms.size > 0" :class="$style.divider">

	<div v-for="room in listeningRooms.values()" :key="room.host.id" :class="$style.row">
		<MkAvatar :class="$style.avatar" :user="room.host" link/>
		<div :class="$style.body">
			<div :class="$style.title"><MkUserName :user="room.host" :nowrap="true"/></div>
			<div v-if="room.status === 'connecting'" :class="$style.sub">{{ i18n.ts._mogomogo.connecting }}</div>
			<div v-else :class="$style.sub">
				<span aria-hidden="true"><i class="ti ti-ear"></i> {{ i18n.tsx._mogomogo.listenersCountShort({ n: room.listenersCount }) }}</span>
				<span :class="$style.srOnly">{{ i18n.tsx._mogomogo.listenersCount({ n: room.listenersCount }) }}</span>
			</div>
		</div>
		<button v-if="room.needsUserGesture" v-tooltip="i18n.ts._mogomogo.tapToPlay" class="_button" :class="$style.button" :aria-label="i18n.ts._mogomogo.tapToPlay" @click="resumePlayback()"><i class="ti ti-player-play" aria-hidden="true"></i></button>
		<input
			v-else
			:class="$style.volume"
			type="range"
			min="0"
			max="1"
			step="0.01"
			:value="room.volume"
			:aria-label="i18n.tsx._mogomogo.volumeOf({ name: room.host.name ?? room.host.username })"
			:aria-valuetext="`${Math.round(room.volume * 100)}%`"
			@input="ev => setListeningVolume(room.host.id, Number((ev.target as HTMLInputElement).value))"
		>
		<button v-tooltip="i18n.ts._mogomogo.stopListening" class="_button" :class="$style.button" :aria-label="i18n.ts._mogomogo.stopListening" @click="stopListening(room.host.id)"><MkMogomogoIcon type="stopListening"/></button>
	</div>
</div>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import * as os from '@/os.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { deviceKind } from '@/utility/device-kind.js';
import MkMogomogoIcon from '@/components/MkMogomogoIcon.vue';
import { announce } from '@/utility/mogomogo/announce.js';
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

/*
 * 重なり順: ページより上、ドロワーメニュー（z-index: 1001）・ウィンドウ・ダイアログ・メニュー・ツールチップ・トーストより下。
 * 下の角に出る通知のポップアップと接続状態の表示は、プレイヤーの高さぶん上にずらす（ui/_common_/common.vue, stream-indicator.vue）。
 * そのために、プレイヤーが占める下の角の高さを CSS 変数で知らせる
 */
const rootEl = useTemplateRef('rootEl');
const INSET_LEFT = '--MI-mogomogoPlayerInsetLeft';
const INSET_RIGHT = '--MI-mogomogoPlayerInsetRight';
const GAP = 16;

function publishInsets() {
	const style = window.document.documentElement.style;
	const height = rootEl.value?.offsetHeight ?? 0;
	const inset = height > 0 ? `${height + GAP}px` : '0px';
	// スマホでは画面の幅いっぱいなので左右どちらの角も占める
	style.setProperty(INSET_LEFT, isMobile.value ? inset : '0px');
	style.setProperty(INSET_RIGHT, inset);
}

const resizeObserver = new ResizeObserver(() => publishInsets());
watch(rootEl, (el, previous) => {
	if (previous) resizeObserver.unobserve(previous);
	if (el) resizeObserver.observe(el);
	publishInsets();
});
watch(isMobile, () => publishInsets());
onBeforeUnmount(() => {
	resizeObserver.disconnect();
	window.document.documentElement.style.removeProperty(INSET_LEFT);
	window.document.documentElement.style.removeProperty(INSET_RIGHT);
});

watch(listeningEnded, ended => {
	if (ended == null) return;
	const name = ended.host.name ?? ended.host.username;
	const text = `${name}: ${ended.reason === 'ended' ? i18n.ts._mogomogo.ended : i18n.ts._mogomogo.connectionFailed}`;
	os.toast(text);
	// トーストは読み上げられないので、ライブリージョンでも伝える
	announce(text);
});

watch(() => hosting.error, reason => {
	if (reason == null) return;
	os.toast(i18n.ts._mogomogo.connectionFailed);
	announce(i18n.ts._mogomogo.connectionFailed);
});
</script>

<style lang="scss" module>
.root {
	position: fixed;
	z-index: 1000;
	left: 16px;
	// モバイルのフッターメニューと、デッキの下のナビゲーションバーの上に置く
	bottom: calc(var(--MI-minBottomSpacing, 0px) + var(--MI-deckBottomNavbarHeight, 0px) + 16px);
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
		bottom: calc(var(--MI-deckBottomNavbarHeight, 0px) + 16px);
		max-height: calc(100dvh - var(--MI-deckBottomNavbarHeight, 0px) - 32px);
	}
}

.divider {
	margin: 0;
	border: none;
	border-top: solid 0.5px var(--MI_THEME-divider);
}

// 見た目は隠し、読み上げには残す
.srOnly {
	position: absolute !important;
	clip-path: inset(50%) !important;
	overflow: hidden !important;
	width: 1px !important;
	height: 1px !important;
	margin: -1px !important;
	padding: 0 !important;
	border: 0 !important;
	white-space: nowrap !important;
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
</style>
