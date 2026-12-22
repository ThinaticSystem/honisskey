<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モゴモゴしているユーザー1人ぶんの行（KT / kt のボタン付き）。モゴモゴのページとウィジェットで使う -->
<template>
<div :class="$style.root">
	<MkAvatar :class="$style.avatar" :user="user" link preview/>
	<div :class="$style.body">
		<MkUserName :user="user" :nowrap="true"/>
		<div :class="$style.acct"><MkAcct :user="user"/></div>
	</div>
	<MkButton v-if="listening" v-tooltip="i18n.ts._mogomogo.stopListening" :aria-label="i18n.ts._mogomogo.stopListening" rounded small :wait="connecting" @click="toggleListening(user)">
		<MkMogomogoIcon type="stopListening"/> {{ i18n.ts._mogomogo.stopListeningShort }}
	</MkButton>
	<MkButton v-else-if="$i" v-tooltip="i18n.ts._mogomogo.listen" :aria-label="i18n.ts._mogomogo.listen" primary rounded small @click="toggleListening(user)">
		<MkMogomogoIcon type="listen"/> {{ i18n.ts._mogomogo.listenShort }}
	</MkButton>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import * as Misskey from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkMogomogoIcon from '@/components/MkMogomogoIcon.vue';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { listeningRooms, toggleListening } from '@/utility/mogomogo/index.js';

const props = defineProps<{
	user: Misskey.entities.UserLite;
}>();

const listening = computed(() => listeningRooms.has(props.user.id));
const connecting = computed(() => listeningRooms.get(props.user.id)?.status === 'connecting');
</script>

<style lang="scss" module>
.root {
	display: flex;
	align-items: center;
	gap: 12px;
}

.avatar {
	flex-shrink: 0;
	width: 46px;
	height: 46px;
	margin-top: 8px;
}

.body {
	flex: 1;
	min-width: 0;
	overflow: hidden;
}

.acct {
	font-size: 0.85em;
	opacity: 0.7;
}
</style>
