<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px; --MI_SPACER-min: 16px; --MI_SPACER-max: 32px;">
		<XServer v-if="interactiveUiFromServer"/>
		<div v-else class="_gaps_m">
			<MkInfo v-if="isSafeMode" warn>{{ i18n.ts.pluginsAreDisabledBecauseSafeMode }}</MkInfo>

			<MkResult v-if="rows.length === 0" type="empty"/>

			<template v-else>
				<MkInfo>{{ i18n.ts.reloadToApplySetting }}</MkInfo>

				<div class="_gaps_s">
					<MkFolder v-for="{ plugin, form, shownEnabled } in rows" :key="plugin.name">
						<template #icon><i :class="plugin.icon ?? 'ti ti-plug'"></i></template>
						<template #suffix>
							<i v-if="form.savedState.enabled" class="ti ti-player-play" style="color: var(--MI_THEME-success);"></i>
							<i v-else class="ti ti-player-pause" style="opacity: 0.7;"></i>
						</template>
						<template #label>
							<div :style="form.savedState.enabled ? '' : 'opacity: 0.7;'">
								{{ plugin.title }}
								<span style="margin-left: 1em; opacity: 0.7;">v{{ plugin.version }}</span>
							</div>
						</template>
						<template v-if="plugin.description" #caption>{{ plugin.description }}</template>
						<template v-if="form.modified.value" #footer>
							<MkFormFooter :form="form"/>
						</template>

						<div class="_gaps_m">
							<MkInfo v-if="plugin.error != null" warn>{{ i18n.ts.somethingHappened }}<br>{{ plugin.error }}</MkInfo>

							<div v-tooltip="unusableReasons[plugin.name] ?? null">
								<MkSwitch v-model="shownEnabled.value" :disabled="!iAmAdmin || unusableReasons[plugin.name] != null">
									<template #label>{{ i18n.ts.enable }}<span v-if="form.modifiedStates.enabled" class="_modified">{{ i18n.ts.modified }}</span></template>
								</MkSwitch>
							</div>

							<MkKeyValue v-if="plugin.description">
								<template #key>{{ i18n.ts.description }}</template>
								<template #value>{{ plugin.description }}</template>
							</MkKeyValue>
						</div>
					</MkFolder>
				</div>
			</template>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import * as Misskey from 'misskey-js';
import { isSafeMode } from '@@/js/config.js';
import XServer from './interactive-ui-plugins.server.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkFormFooter from '@/components/MkFormFooter.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkKeyValue from '@/components/MkKeyValue.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { useForm } from '@/composables/use-form.js';
import { iAmAdmin } from '@/i.js';
import { i18n } from '@/i18n.js';
import { fetchInstance, instance } from '@/instance.js';
import { disabledPluginNames, hostedPlugins, interactiveUiFromServer, pluginUnusableReason } from '@/interactive-ui.js';
import * as os from '@/os.js';
import { definePage } from '@/page.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { suggestReload } from '@/utility/reload-suggest.js';

// interactive-ui のプラグインの有効・無効（サーバー全体）を管理する。サーバーの一覧で起こす画面では XServer（承認・入切・取り消し）
// 一覧は、起動時に読み込んだプラグインの記述。記録は meta の clientOptions.interactiveUi.disabled（無効にしたプラグインの名前）で、切り替えは各ユーザーのリロード後に反映される
// いま有効にできないと答えたプラグインは、スイッチをオフの表示のまま無効にして、プラグインが渡した理由をツールチップで出す（記録は変えない）

type ClientOptions = NonNullable<Misskey.entities.AdminUpdateMetaRequest['clientOptions']> & {
	interactiveUi: { disabled: string[]; };
};

async function save(name: string, enabled: boolean): Promise<void> {
	// 他の管理者の変更を消さないよう、保存の直前に読み直して重ねる
	const meta = await misskeyApi('admin/meta');
	const disabled = disabledPluginNames(meta.clientOptions).filter(x => x !== name);
	if (!enabled) disabled.push(name);

	// サーバーは clientOptions を浅くマージするので、interactiveUi は丸ごと送る
	const clientOptions: ClientOptions = { interactiveUi: { disabled } };
	await os.apiWithDialog('admin/update-meta', { clientOptions });
	await fetchInstance(true);
	suggestReload();
}

const disabledAtOpen = disabledPluginNames(instance.clientOptions);

/** プラグインの名前から、いま有効にできない理由。有効にできるプラグインと、まだ答えていないプラグインは、キーがない */
const unusableReasons = ref<Record<string, string>>({});

const rows = hostedPlugins.value.map(plugin => {
	const form = useForm({
		enabled: !disabledAtOpen.includes(plugin.name),
	}, state => save(plugin.name, state.enabled));

	return {
		plugin,
		form,
		/** スイッチに出す値。いま有効にできないプラグインは、切り替えても使えないので、オフの表示にする */
		shownEnabled: computed({
			get: () => unusableReasons.value[plugin.name] == null && form.state.enabled,
			set: (enabled) => {
				form.state.enabled = enabled;
			},
		}),
	};
});

// この画面を開いたときだけ尋ねる
for (const { plugin } of rows) {
	pluginUnusableReason(plugin.name).then(reason => {
		if (reason != null) unusableReasons.value[plugin.name] = reason;
	});
}

definePage(() => ({
	title: i18n.ts.plugins,
	icon: 'ti ti-plug',
}));
</script>
