<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px; --MI_SPACER-min: 16px; --MI_SPACER-max: 32px;">
		<div class="_gaps_m">
			<MkInfo>{{ i18n.ts._honiplug.restartNote }}</MkInfo>
			<MkLoading v-if="plugins == null && !failed"/>
			<MkError v-else-if="plugins == null" @retry="load"/>
			<!-- 取り直しだけが失敗した時は、前の一覧を残して、古いかもしれないと分かるようにする -->
			<MkInfo v-if="failed && plugins != null" warn>
				<div class="_gaps_s">
					<div role="alert">{{ i18n.ts._honiplug.listRefreshFailed }}</div>
					<div class="_buttons">
						<MkButton :disabled="busy" @click="operate(load)">{{ i18n.ts.retry }}</MkButton>
					</div>
				</div>
			</MkInfo>
			<XOrder v-if="orderDigest != null" :plugins="plugins ?? []" :digest="orderDigest" :busy="busy" @save="saveOrder"/>
			<MkResult v-if="plugins?.length === 0" type="empty"/>
			<div v-else-if="plugins != null" class="_gaps_s">
				<MkFolder v-for="row in rows" :key="row.plugin.name" :data-plugin="row.plugin.name" :data-state="row.state" :defaultOpen="row.open">
					<template #icon><i :class="row.plugin.icon ?? 'ti ti-plug'"></i></template>
					<template #label>{{ row.title }}<span v-if="row.plugin.version != null" style="margin-left: 1em; opacity: 0.7;">v{{ row.plugin.version }}</span></template>
					<template #suffix>
						<i v-if="row.state === 'running'" class="ti ti-circle-check" style="color: var(--MI_THEME-success); margin-right: 4px;"></i>
						<span :style="row.tone == null ? undefined : { color: `var(--MI_THEME-${row.tone})` }"><i v-if="row.tone != null" class="ti ti-alert-triangle" style="margin-right: 4px;"></i>{{ stateLabel(row.state) }}</span>
					</template>

					<div class="_gaps">
						<div v-if="row.description != null">{{ row.description }}</div>

						<MkInfo v-if="row.notice.length > 0" warn>
							<div v-for="(line, index) in row.notice" :key="index">{{ line }}</div>
						</MkInfo>
						<MkInfo v-for="problem in row.plugin.problems.filter(x => x.kind !== 'pagePathTaken')" :key="problem.kind" warn>
							<template v-if="problem.kind === 'clientCodeNotAllowed'">{{ i18n.ts._honiplug.clientCodeNotAllowed }}</template>
							<template v-else>{{ problem.kind }}</template>
						</MkInfo>
						<MkInfo v-for="(line, index) in row.conflicts" :key="index" warn>{{ line }}</MkInfo>
						<XPlacement
							v-if="row.hasPlacement"
							:plugin="row.plugin"
							:plugins="plugins"
							:busy="busy"
							@save="(placement, digest) => savePlacement(row.plugin.name, placement, digest)"
						/>

						<template v-if="row.plugin.declaration != null">
							<!-- defaultOpen は作る時にしか効かないので、承認が要る状態に変わったら作り直す -->
							<MkFolder :key="String(row.needsApproval)" :defaultOpen="row.needsApproval">
								<template #label>{{ i18n.ts._honiplug.reviewTitle }}</template>
								<div class="_gaps_s">
									<MkInfo v-if="row.plugin.client != null" warn>{{ i18n.ts._honiplug.whereItRuns }}</MkInfo>
									<MkKeyValue v-for="item in row.review" :key="item.key">
										<template #key>{{ item.label }}</template>
										<template #value><div v-for="(line, index) in item.lines" :key="index">{{ line }}</div></template>
									</MkKeyValue>
									<MkFolder>
										<template #label>{{ i18n.ts._honiplug.fullDeclaration }}</template>
										<pre style="white-space: pre-wrap; word-break: break-all;">{{ JSON.stringify(row.plugin.declaration, null, 2) }}</pre>
									</MkFolder>
								</div>
							</MkFolder>

							<!-- 宣言が変わったら、欄を作り直す -->
							<XSettings
								v-if="row.hasSettings"
								:key="JSON.stringify(row.plugin.configSchema)"
								:plugin="row.plugin"
								:busy="busy"
								:operate="operate"
								:save="(config, configDigest) => saveConfig(row.plugin.name, config, configDigest)"
								:reload="load"
							/>
						</template>

						<div v-if="row.plugin.declaration != null || row.canDeleteData" class="_buttons">
							<template v-if="row.plugin.declaration != null">
								<MkButton
									v-if="row.plugin.approval?.status !== 'approved'"
									primary
									:disabled="busy"
									data-action="approve"
									@click="turnOn(row.plugin)"
								>{{ i18n.ts._honiplug.approveAndEnable }}</MkButton>
								<MkButton
									v-else-if="!row.plugin.enabled"
									primary
									:disabled="busy || !row.plugin.configured"
									data-action="enable"
									@click="turnOn(row.plugin)"
								>{{ i18n.ts._honiplug.enable }}</MkButton>
								<MkButton
									v-if="row.state === 'failed' && row.plugin.enabled"
									primary
									:disabled="busy"
									data-action="retry"
									@click="tryAgain(row.plugin)"
								>{{ i18n.ts._honiplug.tryAgain }}</MkButton>
								<MkButton v-if="row.plugin.enabled" :disabled="busy" data-action="disable" @click="turnOff(row.plugin)">{{ i18n.ts._honiplug.disable }}</MkButton>
								<MkButton
									v-if="row.plugin.approval?.status !== 'none'"
									danger
									:disabled="busy"
									data-action="revoke"
									@click="revoke(row.plugin, row.title)"
								>{{ i18n.ts._honiplug.revoke }}</MkButton>
							</template>
							<MkButton
								v-if="row.canDeleteData"
								danger
								:disabled="busy"
								data-action="deleteData"
								@click="deleteData(row.plugin.name, row.title)"
							>{{ i18n.ts._honiplug.deleteData }}</MkButton>
						</div>
						<div v-if="row.plugin.declaration != null && row.plugin.enabled && !row.needsApproval && row.afterTurnOff.length > 0" style="opacity: 0.7; font-size: 0.85em;">
							{{ i18n.ts._honiplug.afterTurnOff }}: {{ row.afterTurnOff.join(', ') }}
						</div>
					</div>
				</MkFolder>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onUnmounted, ref, shallowRef } from 'vue';
import type * as Misskey from 'misskey-js';
import { configFieldsOf } from './honiplug-plugins.config.js';
import XSettings from './honiplug-plugins.settings.vue';
import XPlacement from './honiplug-plugins.placement.vue';
import XOrder from './honiplug-plugins.order.vue';
import { isOrderable } from './honiplug-plugins.order.js';
import { conflictLine, noticeOf, stateLabel, toneOf } from './honiplug-plugins.notice.js';
import { conflictsOf, isPlaced, placementFieldsOf } from './honiplug-plugins.placement.js';
import type { Placement } from './honiplug-plugins.placement.js';
import { alertRefusal } from './honiplug-plugins.refusal.js';
import { afterTurnOffLines, reviewOf } from './honiplug-plugins.review.js';
import { canDeleteData, missingConfigOf, stateOf } from './honiplug-plugins.state.js';
import type { AdminPlugin } from './honiplug-plugins.state.js';
import { asPlainMfm } from '@/utility/as-plain-mfm.js';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkKeyValue from '@/components/MkKeyValue.vue';
import { i18n } from '@/i18n.js';
import { fetchInstance } from '@/instance.js';
import { chosenName, pluginText, pluginTitle } from '@/honiplug/texts.js';
import { endPlugin } from '@/honiplug/lifetime.js';
import { isCorePath } from '@/honiplug/routes.js';
import * as os from '@/os.js';
import { definePage } from '@/page.js';
import { misskeyApi } from '@/utility/misskey-api.js';

// 管理 → プラグイン（サーバーの口で承認・入切・取り消し・設定）。一覧も保存先もサーバーで、画面は何も覚えない（保存していない入力を除く）

const plugins = shallowRef<readonly AdminPlugin[] | null>(null);
const failed = ref(false);
const busy = ref(false);
/** 「準備しています」「起動をやり直しています」のあいだの読み直し */
let poll: number | null = null;
let gone = false;
/** 後から送った読み直しより遅れて返った答えは、捨てる */
let latest = 0;

async function load(): Promise<void> {
	if (poll != null) window.clearTimeout(poll);
	poll = null;
	const mine = ++latest;

	try {
		const listed: readonly AdminPlugin[] = await misskeyApi('admin/plugins/list');
		if (mine !== latest) return;
		plugins.value = listed;
		failed.value = false;
	} catch (err) {
		if (mine !== latest) return;
		console.error('honiplug: failed to list the plugins:', err);
		failed.value = true;
	}

	if (!gone && plugins.value?.some(x => ['preparing', 'retrying'].includes(stateOf(x)))) poll = window.setTimeout(load, 2000);
}

/** 操作が済んだ後も、この間は口を押せないままにする（同じ場所に入れ替わった口・上がってきた口へ、二度目の押しを通さない） */
const SETTLE_IN_MS = 700;

async function operate(run: () => Promise<void>): Promise<void> {
	busy.value = true;
	try {
		await run();
	} finally {
		window.setTimeout(() => { busy.value = false; }, SETTLE_IN_MS);
	}
}

/** turnedOff は、この要求で切るプラグインの名前。受け付けられたら、この画面で動いている分に知らせる */
const perform = (request: () => Promise<unknown>, turnedOff: string | null = null) => operate(async () => {
	try {
		await request();
		if (turnedOff != null) endPlugin(turnedOff, 'disabled');
		// ロールの項目などは、meta に混ざって届く
		fetchInstance(true);
	} catch (err) {
		await alertRefusal(err);
	}

	// 結果がどうでも、サーバーの言う姿を出し直す
	await load();
});

const send = (params: Misskey.entities.AdminPluginsUpdateRequest, turnedOff: string | null = null) =>
	perform(() => misskeyApi('admin/plugins/update', params), turnedOff);

async function saveConfig(name: string, config: Record<string, unknown>, configDigest: string | null): Promise<void> {
	await misskeyApi('admin/plugins/update', { name, config, ...(configDigest == null ? {} : { configDigest }) });
	fetchInstance(true);
}

// 有効にする時は、見ていた設定の版も添える（外部への通信の宛先は、設定で変わる）。止める操作には添えない（断られないように）
const turnOn = (plugin: AdminPlugin) => send({
	name: plugin.name,
	enabled: true,
	...(plugin.declarationDigest == null ? {} : { declarationDigest: plugin.declarationDigest }),
	...(plugin.configDigest == null ? {} : { configDigest: plugin.configDigest }),
});
const turnOff = (plugin: AdminPlugin) => send({ name: plugin.name, enabled: false }, plugin.name);
const tryAgain = (plugin: AdminPlugin) => send({ name: plugin.name, retry: true });
/** 印を添えて、ほかの管理者の選びを上書きしないようにする。断られても一覧は取り直すので、選び直せる */
const savePlacement = (name: string, placement: Placement, placementDigest: string | null) => send({
	name,
	placement,
	...(placementDigest == null ? {} : { placementDigest }),
});

/** 並びの印を添えて、ほかの管理者の並べ替えを上書きしないようにする */
const saveOrder = (ids: string[], orderDigest: string) => perform(() => misskeyApi('admin/plugins/reorder', { ids, orderDigest }));
/** 並べる相手が 2 つ以上ある時だけ、並び順を出す */
const orderDigest = computed(() => {
	const orderable = (plugins.value ?? []).filter(isOrderable);
	return orderable.length < 2 ? null : orderable[0].orderDigest;
});

async function revoke(plugin: AdminPlugin, title: string): Promise<void> {
	const { canceled } = await os.confirm({
		type: 'warning',
		text: i18n.tsx._honiplug.revokeConfirm({ name: asPlainMfm(title) }),
		okText: i18n.ts._honiplug.revoke,
	});
	if (!canceled) await send({ name: plugin.name, revoke: true }, plugin.name);
}

async function deleteData(name: string, title: string): Promise<void> {
	const { canceled } = await os.confirm({
		type: 'warning',
		text: i18n.tsx._honiplug.deleteDataConfirm({ name: asPlainMfm(title) }),
		okText: i18n.ts._honiplug.deleteData,
	});
	if (!canceled) await perform(() => misskeyApi('admin/plugins/delete-data', { name }), name);
}

const conflicts = computed(() => conflictsOf(plugins.value ?? [], isCorePath, (plugin, key) => chosenName(plugin.texts, key)));

const rows = computed(() => (plugins.value ?? []).map(plugin => {
	const state = stateOf(plugin);
	const found = conflicts.value.get(plugin.name) ?? [];
	const tone = toneOf(state) ?? (found.length > 0 ? 'warn' : null);
	const missing = missingConfigOf(plugin).map(path => pluginText(plugin.texts, ['config', path, 'title']) ?? path);

	return {
		plugin,
		state,
		tone,
		open: state === 'pending' || tone != null,
		needsApproval: state === 'pending' || state === 'changed',
		title: pluginTitle(plugin.texts, plugin.name),
		description: pluginText(plugin.texts, ['description']) ?? plugin.description,
		notice: noticeOf(plugin, state, missing),
		review: reviewOf(plugin),
		canDeleteData: canDeleteData(plugin),
		conflicts: found.map(conflict => conflictLine(plugins.value ?? [], plugin, conflict)),
		// 選ぶ余地のある承認済みの物だけ（サーバーも、承認していない物は断る）
		hasPlacement: isPlaced(plugin) && plugin.placementDigest != null && placementFieldsOf(plugin).length > 0,
		// 保存の衝突を見分ける印（configDigest）が無ければ、設定の欄を出さない
		hasSettings: typeof plugin.configDigest === 'string' && configFieldsOf(plugin.configSchema, plugin.requirements).length > 0,
		afterTurnOff: afterTurnOffLines(plugin.afterTurnOff),
	};
}));

onUnmounted(() => {
	gone = true;
	if (poll != null) window.clearTimeout(poll);
});

load();

definePage(() => ({
	title: i18n.ts._honiplug.title,
	icon: 'ti ti-plug',
}));
</script>
