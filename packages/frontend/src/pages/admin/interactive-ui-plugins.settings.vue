<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<!-- defaultOpen は作る時にしか効かないので、設定が足りなく（正しくなく）なったら作り直す。入力の値は、ここ（外側）が持つ -->
<MkFolder :key="opening" :defaultOpen="needsAttention" data-settings>
	<template #label>{{ i18n.ts.settings }}</template>
	<template v-if="form.modified.value" #footer>
		<!-- 断られた理由は、下へ送らなくても見えるように、帯の中の、保存の口のすぐ上に出す -->
		<div class="_gaps_s">
			<MkInfo v-if="reason != null" warn>{{ i18n.tsx._interactiveUiPlugins.serverMessage({ message: reason }) }}</MkInfo>
			<MkFormFooter :form="footerForm" :canSaving="!saving && !busy && broken.length === 0"/>
		</div>
	</template>

	<div class="_gaps_m">
		<XField v-for="field in fields" :key="field.path" :field="field" :form="form" :texts="plugin.texts" :disabled="saving"/>
	</div>
</MkFolder>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref, watch } from 'vue';
import XField from './interactive-ui-plugins.field.vue';
import { brokenPathsOf, configFieldsOf, configToSend, editorValuesOf } from './interactive-ui-plugins.config.js';
import type { EditorValues } from './interactive-ui-plugins.config.js';
import { asPlainMfm, missingConfigOf, stateOf } from './interactive-ui-plugins.state.js';
import type { AdminPlugin } from './interactive-ui-plugins.state.js';
import MkFolder from '@/components/MkFolder.vue';
import MkFormFooter from '@/components/MkFormFooter.vue';
import MkInfo from '@/components/MkInfo.vue';
import { useForm } from '@/composables/use-form.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

// プラグインの設定（1 件分）。欄の値は画面が持ち、一覧の読み直し（準備中の 2 秒おき・ほかの行の操作）では、
// 変えていない欄だけを、サーバーの値に合わせる

const props = defineProps<{
	plugin: AdminPlugin;
	busy: boolean;
	/** 操作を 1 つ流す。その間と、済んだ後の少しの間は、画面の口を押せない */
	operate: (run: () => Promise<void>) => Promise<void>;
	/** update を送る。断られたら例外 */
	save: (config: Record<string, unknown>, configDigest: string | null) => Promise<void>;
	/** 一覧を読み直す */
	reload: () => Promise<void>;
}>();

const fields = computed(() => configFieldsOf(props.plugin.configSchema, props.plugin.requirements));
const needsAttention = computed(() => missingConfigOf(props.plugin).length > 0 || stateOf(props.plugin) === 'badConfig');
const opening = ref(0);
watch(needsAttention, needs => {
	if (needs) opening.value++;
});

const saving = ref(false);
/** INVALID_CONFIG の理由（サーバーの文） */
const reason = ref<string | null>(null);
/** 欄の値の土台になった版。変えている間は動かさない（ほかの管理者の保存を、CONFIG_CHANGED で知るため） */
let baseDigest = props.plugin.configDigest ?? null;
let conflicted = false;

const form = useForm<EditorValues>(editorValuesOf(fields.value, props.plugin.config), async state => {
	const config = configToSend(fields.value, props.plugin.config, form.savedState, state);
	reason.value = null;
	try {
		await props.save(config, baseDigest);
	} catch (err) {
		const error = err as { code?: string; message?: string; info?: { reason?: string; }; };
		if (error.code === 'INVALID_CONFIG') {
			reason.value = error.info?.reason ?? error.message ?? '';
		} else if (error.code === 'CONFIG_CHANGED') {
			conflicted = true;
			os.alert({ type: 'warning', text: i18n.ts._interactiveUiPlugins.configChanged });
		} else {
			os.alert({ type: 'error', title: i18n.ts.somethingHappened, text: asPlainMfm([error.message, error.info?.reason].filter(Boolean).join('\n')) });
		}
		throw err;
	}
});

const broken = computed(() => brokenPathsOf(fields.value, form.state));

async function submit(): Promise<void> {
	if (saving.value) return;
	saving.value = true;
	await props.operate(async () => {
		// 断られた時の知らせは、保存の関数で済んでいる。入力は残る
		await form.save().catch(err => console.warn('interactive-ui: failed to save the config of a plugin:', err));
		await props.reload();
		await nextTick();
		// 知らせた後の次の保存は、読み直した版を土台にする
		if (conflicted) baseDigest = props.plugin.configDigest ?? null;
		conflicted = false;
		saving.value = false;
	});
}

// 保存の返事を待つ間は、「破棄」も効かない
const footerForm = {
	...form,
	save: submit,
	discard: () => {
		if (!saving.value) form.discard();
	},
};

watch(() => props.plugin, plugin => {
	const next = editorValuesOf(fields.value, plugin.config);
	for (const [path, value] of Object.entries(next)) {
		if (form.state[path] === form.savedState[path]) form.state[path] = value;
		form.savedState[path] = value;
	}
});

watch([() => props.plugin.configDigest, form.modified], ([digest, modified]) => {
	if (modified) return;
	baseDigest = digest ?? null;
	reason.value = null;
});
</script>
