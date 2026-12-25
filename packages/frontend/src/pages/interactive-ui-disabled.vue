<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps">
			<MkInfo warn>{{ i18n.tsx.interactiveUiPluginNotEnabled({ name: props.title }) }}</MkInfo>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import MkInfo from '@/components/MkInfo.vue';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';

// サーバー全体で無効にされた interactive-ui のプラグインが、追加するはずだったページのパスに置く
// ページの題とアイコンは、プラグインの記述のもの。知らせの文の {name} も、記述の表示名

const props = defineProps<{
	title: string;
	icon?: string;
}>();

definePage(() => ({
	title: props.title,
	icon: props.icon,
}));
</script>
