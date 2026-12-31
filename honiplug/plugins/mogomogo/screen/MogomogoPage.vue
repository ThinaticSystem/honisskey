<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps">
	<MkTip k="honiplug:mogomogo:tip">
		<div class="_gaps_s">
			<div>{{ t('tip') }}</div>
			<div>{{ t('tipHeadphones') }}</div>
		</div>
	</MkTip>

	<!-- どちらかだけを許された人には、できないことを伝えない -->
	<MkInfo v-if="!canSpeak && !canListen">{{ t('notAvailableForThisAccount') }}</MkInfo>

	<section v-if="canSpeak" class="_panel" :class="$style.section" :aria-label="t('options')">
		<h2 :class="$style.title">{{ t('options') }}</h2>
		<OwnBroadcast/>
	</section>

	<section v-if="canListen" class="_panel" :class="$style.section" :aria-label="t('mogomogoingUsers')">
		<h2 :class="$style.title">{{ t('mogomogoingUsers') }}</h2>
		<BroadcasterList/>
	</section>
</div>
</template>

<script lang="ts" setup>
import { MkInfo } from 'honiplug-kit';
import BroadcasterList from './BroadcasterList.vue';
import OwnBroadcast from './OwnBroadcast.vue';
import { useScreen } from './screen.js';

const { host: { t }, session: { canSpeak, canListen } } = useScreen();
</script>

<style lang="scss" module>
.section {
	padding: 20px;
}

.title {
	margin: 0 0 16px;
	font-size: 1em;
	font-weight: bold;
}
</style>
