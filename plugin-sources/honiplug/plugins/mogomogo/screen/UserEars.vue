<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- ユーザーページの上部と、ユーザーのポップアップのボタン -->
<template>
<div v-if="user.id !== me.id && canListen && broadcasters.has(user.id)" :class="$style[look]">
	<EarsButton :user="user.id" :look="look"/>
</div>
<MkA v-else-if="look === 'banner' && user.id === me.id && canSpeak" v-tooltip="t('options')" to="/mogomogo" class="_button" :class="$style.link">
	<i class="ti ti-microphone" aria-hidden="true"></i> {{ t('mogomogo') }}
</MkA>
</template>

<script lang="ts" setup>
import { watch } from 'vue';
import { MkA } from 'honiplug-kit';
import EarsButton from './EarsButton.vue';
import { useScreen } from './screen.js';
import type { UserLite } from './session/broadcasters.js';

const props = defineProps<{
	user: UserLite;
	look: 'banner' | 'popup';
}>();

const { host: { t }, session: { me, canSpeak, canListen, broadcasters } } = useScreen();

// ミュートしている人は一覧に出ないが、ここからは聞ける
watch(() => props.user, user => {
	if (canListen.value) broadcasters.lookUp(user);
}, { immediate: true });
</script>

<style lang="scss" module>
.banner {
	display: inline-block;
	vertical-align: bottom;
}

.popup {
	// メニューとフォローのボタンの左
	position: absolute;
	top: 8px;
	right: 76px;
}

.link {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	vertical-align: bottom;
	box-sizing: border-box;
	height: 31px;
	padding: 0 10px;
	border-radius: 16px;
	color: #fff;
	text-shadow: 0 0 8px #000;
	font-size: 14px;
	font-weight: bold;
	background: rgba(255, 255, 255, 0.15);
}
</style>
