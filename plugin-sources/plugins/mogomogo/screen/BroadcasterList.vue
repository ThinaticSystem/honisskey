<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モゴモゴしている人の一覧。ページとウィジェットに出す -->
<template>
<MkLoading v-if="!broadcasters.fetched.value"/>
<div v-else-if="users.length === 0" :class="$style.empty">{{ t('noMogomogoingUsers') }}</div>
<div v-else :class="$style.users">
	<div v-for="user in users" :key="user.id" :class="$style.user">
		<MkAvatar :class="$style.avatar" :user="user" link preview/>
		<div :class="$style.body">
			<MkUserName :user="user" nowrap/>
			<div :class="$style.acct"><MkAcct :user="user"/></div>
		</div>
		<EarsButton :user="user.id" look="row"/>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { MkAvatar, MkLoading, MkUserName } from 'honiplug-kit';
import EarsButton from './EarsButton.vue';
import { useScreen } from './screen.js';

const { host: { t }, session: { me, broadcasters } } = useScreen();

const users = computed(() => broadcasters.users.value.filter(user => user.id !== me.id));
</script>

<style lang="scss" module>
.empty {
	font-size: 0.9em;
	opacity: 0.8;
}

.users {
	display: grid;
	gap: 12px;
}

.user {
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
