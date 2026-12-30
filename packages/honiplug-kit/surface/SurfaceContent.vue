<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- A value, by its form. Texts can be of other users: they are never drawn as HTML or MFM -->
<template>
<MkTime v-if="content.form === 'dateTime'" :time="content.text" mode="detail"/>
<img v-else-if="content.form === 'image'" :class="$style.image" :src="content.url" :alt="content.alt" loading="lazy"/>
<a v-else-if="content.form === 'link'" class="_link" :href="content.url" target="_blank" rel="noopener nofollow">{{ content.text }}</a>
<span v-else-if="content.form === 'boolean'">{{ content.value ? i18n.ts.yes : i18n.ts.no }}</span>
<span v-else-if="content.form === 'richText'"><template v-for="(part, i) in content.parts" :key="i"><template v-if="typeof part === 'string'">{{ part }}</template><img v-else :class="$style.emoji" :src="part.image" :alt="part.alt"/></template></span>

<dl v-else-if="content.form === 'pairs'" :class="$style.pairs">
	<div v-for="pair in content.pairs.filter(({ content: { form }, edited }) => form !== 'empty' && !edited)" :key="pair.term">
		<template v-if="pair.valueText != null">{{ pair.valueText }}</template>
		<template v-else>
			<dt>{{ pair.term }}</dt>
			<dd><SurfaceContent :surface="surface" :content="pair.content"/></dd>
		</template>
	</div>
</dl>

<ul v-else-if="content.form === 'list'">
	<li v-for="(item, i) in content.items" :key="i"><SurfaceContent :surface="surface" :content="item"/></li>
</ul>

<div v-else-if="content.form === 'case'">
	{{ content.label }}
	<SurfaceContent v-if="content.rest != null" :surface="surface" :content="content.rest"/>
</div>

<div v-else-if="content.form === 'thing'" class="_gaps_s">
	<SurfaceContent :surface="surface" :content="content.thing.content"/>
	<div v-if="actionsOf(content.thing).length > 0" class="_buttons">
		<template v-for="{ key, form } in actionsOf(content.thing)" :key="key">
			<SurfaceRun v-if="form.fields.length === 0" :surface="surface" :form="form" inline small rounded short/>
			<SurfaceForm v-else :surface="surface" :form="form"/>
		</template>
	</div>
</div>

<span v-else-if="content.form !== 'empty'" :class="$style.text">{{ content.text }}</span>
</template>

<script lang="ts" setup>
import { actionsOf } from './offered.js';
import SurfaceForm from './SurfaceForm.vue';
import SurfaceRun from './SurfaceRun.vue';
import type { Content } from 'msie/adapter/dom.contract.js';
import type { Surface } from './use-surface.js';
import { i18n } from '@/i18n.js';

defineProps<{
	surface: Surface;
	content: Content;
}>();
</script>

<style lang="scss" module>
.text {
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}

.image {
	max-width: 100%;
	max-height: 200px;
}

.emoji {
	height: 1.25em;
	vertical-align: -0.25em;
}

.pairs {
	margin: 0;

	dt {
		font-size: 0.85em;
		opacity: 0.75;
	}

	dd {
		margin: 0 0 8px;
	}
}
</style>
