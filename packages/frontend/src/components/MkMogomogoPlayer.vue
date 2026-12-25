<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モゴモゴの配信中・聴取中にどのページでも表示する小さなプレイヤー -->
<template>
<div v-if="myMogomogo.status === 'live' || prickedEars.size > 0" ref="rootEl" :class="[$style.root, { [$style.withSidebar]: !isMobile }]" :style="{ zIndex }" class="_acrylic" role="region" :aria-label="i18n.ts._mogomogo.mogomogo">
	<!-- 自分のモゴモゴは常にいちばん上。聞き耳との間は線で区切る -->
	<div v-if="myMogomogo.status === 'live' && $i" :class="$style.row">
		<MkAvatar :class="$style.avatar" :user="$i"/>
		<MkA to="/mogomogo" :class="$style.body">
			<div :class="$style.title">{{ i18n.ts._mogomogo.mogomogoing }}</div>
			<div v-if="myMogomogo.reconnecting" :class="[$style.sub, $style.warn]" role="status"><i class="ti ti-refresh" aria-hidden="true"></i> {{ i18n.ts._mogomogo.reconnectingMutteringConnection }}</div>
			<div v-else-if="!myMogomogo.backendReachable" :class="[$style.sub, $style.warn]" role="status"><i class="ti ti-wifi-off" aria-hidden="true"></i> {{ i18n.ts._mogomogo.reconnecting }}</div>
			<div v-else :class="$style.sub">
				<span aria-hidden="true"><i class="ti ti-ear"></i> {{ i18n.tsx._mogomogo.listenersCountShort({ n: myMogomogo.listenersCount }) }}</span>
				<span :class="$style.srOnly">{{ i18n.tsx._mogomogo.listenersCount({ n: myMogomogo.listenersCount }) }}</span>
			</div>
		</MkA>
		<button v-tooltip="i18n.ts._mogomogo.stop" class="_button" :class="$style.button" :aria-label="i18n.ts._mogomogo.stop" @click="stopMogomogo()"><MkMogomogoIcon type="stop"/></button>
	</div>

	<hr v-if="myMogomogo.status === 'live' && $i && prickedEars.size > 0" :class="$style.divider">

	<div v-for="ears in prickedEars.values()" :key="ears.host.id" :class="$style.row">
		<MkAvatar :class="$style.avatar" :user="ears.host" link/>
		<div :class="$style.body">
			<div :class="$style.title"><MkUserName :user="ears.host" :nowrap="true"/></div>
			<div v-if="ears.status === 'connecting'" :class="$style.sub">{{ i18n.ts._mogomogo.connecting }}</div>
			<div v-else-if="ears.reconnecting" :class="[$style.sub, $style.warn]" role="status"><i class="ti ti-refresh" aria-hidden="true"></i> {{ i18n.ts._mogomogo.reconnectingConnection }}</div>
			<div v-else-if="!ears.backendReachable" :class="[$style.sub, $style.warn]" role="status"><i class="ti ti-wifi-off" aria-hidden="true"></i> {{ i18n.ts._mogomogo.reconnecting }}</div>
			<div v-else :class="$style.sub">
				<span aria-hidden="true"><i class="ti ti-ear"></i> {{ i18n.tsx._mogomogo.listenersCountShort({ n: ears.listenersCount }) }}</span>
				<span :class="$style.srOnly">{{ i18n.tsx._mogomogo.listenersCount({ n: ears.listenersCount }) }}</span>
			</div>
		</div>
		<button v-if="ears.needsUserGesture" v-tooltip="i18n.ts._mogomogo.tapToPlay" class="_button" :class="$style.button" :aria-label="i18n.ts._mogomogo.tapToPlay" @click="resumePlayback()"><i class="ti ti-player-play" aria-hidden="true"></i></button>
		<!-- iOS では音量を端末のボタンで決めるので、スライダーを出さない -->
		<!-- 音量は、動画や音声の再生と同じスライダーにする。スライダーそのものには名前を付けられないので、まとまりに付ける -->
		<div v-else-if="volumeAdjustable" role="group" :class="$style.volume" :aria-label="i18n.tsx._mogomogo.volumeOf({ name: ears.host.name ?? ears.host.username })">
			<MkMediaRange :modelValue="ears.volume" @update:modelValue="v => setEarsVolume(ears.host.id, Number(v))"/>
		</div>
		<!-- つながるまでは押せない（一覧の行やプロフィールと同じ） -->
		<button v-tooltip="i18n.ts._mogomogo.foldEars" class="_button" :class="[$style.button, { [$style.wait]: ears.status === 'connecting' }]" :disabled="ears.status === 'connecting'" :aria-label="i18n.ts._mogomogo.foldEars" @click="foldEars(ears.host.id)"><MkMogomogoIcon type="foldEars"/></button>
	</div>
</div>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import { $i } from '@/i.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { deviceKind } from '@/utility/device-kind.js';
import MkMogomogoIcon from '@/components/MkMogomogoIcon.vue';
import MkMediaRange from '@/components/MkMediaRange.vue';
import { myMogomogo, stopMogomogo } from '@/utility/mogomogo/muttering.js';
import { prickedEars, resumePlayback, setEarsVolume, foldEars } from '@/utility/mogomogo/ears.js';
import { isVolumeAdjustable } from 'mogomogo/client';

const volumeAdjustable = isVolumeAdjustable();

// 重なり順はほかの常に出ている部品（接続の表示など）と同じく、os から受け取る
const zIndex = os.claimZIndex('high');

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
	const style = window.document.body.style;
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
	window.document.body.style.removeProperty(INSET_LEFT);
	window.document.body.style.removeProperty(INSET_RIGHT);
});
</script>

<style lang="scss" module>
.root {
	position: fixed;
	left: 16px;
	// モバイルのフッターメニューと、デッキの下のナビゲーションバーの上に置く
	bottom: calc(var(--MI-minBottomSpacing, 0px) + var(--MI-deckBottomSpacing, 0px) + 16px);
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
		bottom: calc(var(--MI-deckBottomSpacing, 0px) + 16px);
		max-height: calc(100dvh - var(--MI-deckBottomSpacing, 0px) - 32px);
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

.warn {
	color: var(--MI_THEME-warn);
}

.volume {
	width: 64px;
	flex-shrink: 0;
}

.button {
	width: 32px;
	height: 32px;
	border-radius: 100%;
	flex-shrink: 0;

	&:not(:disabled):hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:disabled {
		opacity: 0.5;
	}

	&.wait {
		cursor: wait !important;
	}
}
</style>
