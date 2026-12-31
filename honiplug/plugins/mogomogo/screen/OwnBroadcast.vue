<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 自分のモゴモゴ: 始める・やめると、入力の設定。ページと、タイムラインのボタンの窓に出す -->
<template>
<div :class="$style.root">
	<MkAvatar :class="$style.avatar" :user="me"/>
	<div class="_gaps_s" :class="$style.body">
		<div v-if="live" :class="$style.listeners"><i class="ti ti-ear" aria-hidden="true"></i> {{ t('listenersCount', { n: broadcasting.state.listeners }) }}</div>

		<!-- 許可の前は名前が取れないので、開いた時にマイクの許可を求める -->
		<MkFolder @opened="surface.submit(surface.form('loadDevices')!)">
			<template #icon><i class="ti ti-microphone" aria-hidden="true"></i></template>
			<template #label>{{ t('inputDevice') }}</template>
			<!-- 長い名前は1行に省く。開くと、選択肢に全文が出る -->
			<template #caption><div v-tooltip="deviceName" :class="$style.device">{{ deviceName }}</div></template>
			<SurfaceForm :surface="surface" :form="surface.form('selectDevice')!" immediate/>
		</MkFolder>

		<MkInfo v-if="devices.state.unavailable" warn>{{ t('deviceUnavailable') }}</MkInfo>
		<SurfaceForm :surface="surface" :form="surface.form('setChannelMode')!" immediate/>

		<!-- 1つのボタンが入れ替わるので、押した後もフォーカスが残る -->
		<OperationButton :operation="live ? 'stop' : 'start'" :gradate="!live"/>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { MkAvatar, MkFolder, MkInfo, SurfaceForm } from 'honiplug-kit';
import OperationButton from './OperationButton.vue';
import { useScreen } from './screen.js';

const { host: { t }, session: { me, broadcasting, devices }, surface } = useScreen();
const { live } = broadcasting;

const deviceName = computed(() => devices.choices().find(device => device.id === devices.state.id)?.label ?? t('defaultDevice'));
</script>

<style lang="scss" module>
.root {
	display: flex;
	gap: 16px;
	align-items: flex-start;
}

.avatar {
	width: 64px;
	height: 64px;
	margin: 16px 8px 0;
}

.body {
	flex: 1;
	min-width: 0;
}

.listeners {
	font-weight: bold;
	color: var(--MI_THEME-accent);
}

.device {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
</style>
