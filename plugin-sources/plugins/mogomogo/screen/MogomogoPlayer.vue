<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モゴモゴしている間と、聞き耳を立てている間、どのページにも出しておく -->
<template>
<div v-if="live || ears.size > 0" class="_acrylic" :class="$style.root" role="region" :aria-label="t('mogomogo')">
	<div v-if="live" :class="$style.row">
		<MkAvatar :class="$style.avatar" :user="me"/>
		<MkA to="/mogomogo" :class="$style.body">
			<div :class="$style.name">{{ t('mogomogoing') }}</div>
			<ConnectionStatus :connection="broadcasting.state" :reconnecting="t('reconnectingMutteringConnection')"/>
		</MkA>
		<OperationButton operation="stop" look="icon"/>
	</div>

	<hr v-if="live && ears.size > 0" :class="$style.divider">

	<div v-for="ear in ears.values()" :key="ear.user.id" :class="$style.row">
		<MkAvatar :class="$style.avatar" :user="ear.user" link/>
		<div :class="$style.body">
			<div :class="$style.name"><MkUserName :user="ear.user" nowrap/></div>
			<div v-if="ear.session == null" :class="$style.connecting">{{ t('connecting') }}</div>
			<ConnectionStatus v-else :connection="ear" :reconnecting="t('reconnectingConnection')"/>
		</div>

		<OperationButton v-if="ear.blocked" operation="resumePlayback" :user="ear.user.id" look="icon"/>
		<!-- iOS では、音量は端末のボタンで決まる -->
		<div v-else-if="isVolumeAdjustable()" role="group" :class="$style.volume" :aria-label="t('volumeOf', { name: nameOf(ear.user) })">
			<MkMediaRange :modelValue="ear.volume" @update:modelValue="volume => surface.submit(surface.form('setVolume', ear.user.id)!, { volume: String(volume) })"/>
		</div>

		<OperationButton operation="foldEars" :user="ear.user.id" look="icon"/>
	</div>
</div>
</template>

<script lang="ts" setup>
import { MkA, MkAvatar, MkMediaRange, MkUserName } from 'honiplug-kit';
import { isVolumeAdjustable } from 'mogomogo/client';
import ConnectionStatus from './ConnectionStatus.vue';
import OperationButton from './OperationButton.vue';
import { useScreen } from './screen.js';
import { nameOf } from './session/broadcasters.js';

const { host: { t }, session: { me, broadcasting, listening: { ears } }, surface } = useScreen();
const { live } = broadcasting;
</script>

<style lang="scss" module>
.root {
	display: grid;
	gap: 8px;
	box-sizing: border-box;
	width: 324px;
	max-width: 100%;
	max-height: 100%;
	padding: 8px 12px;
	overflow-y: auto;
	border-radius: 16px;
	box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
}

.divider {
	margin: 0;
	border: none;
	border-top: solid 0.5px var(--MI_THEME-divider);
}

.row {
	display: flex;
	align-items: center;
	gap: 10px;
}

.avatar {
	flex-shrink: 0;
	width: 36px;
	height: 36px;
}

.body {
	flex: 1;
	min-width: 0;
	color: inherit;
}

.name {
	overflow: hidden;
	font-size: 0.9em;
	font-weight: bold;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.connecting {
	font-size: 0.8em;
	opacity: 0.8;
}

.volume {
	flex-shrink: 0;
	width: 64px;
}
</style>
