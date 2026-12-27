/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 承認されて入のプラグインの実績。一覧はサーバーの meta の pluginClients[].achievements、題と説明は訳語の _manifest.achievements
// 名前は「<プラグインの id>:<名前>」。本体の実績の名前に「:」はない。読めない宣言は、その1つを出さないだけにする

import { shallowRef } from 'vue';
import { isSafeMode } from '@@/js/config.js';
import { i18n } from '@/i18n.js';
import { interactiveUiFromServer } from '@/interactive-ui.js';
import { assetUrl, embeddedList, fetchList } from '@/interactive-ui-clients.js';
import { fetchPluginTexts, pluginText } from '@/interactive-ui-plugin-words.js';
import { claimAchievement } from '@/utility/achievements.js';

/** 本体の ACHIEVEMENT_BADGES と同じ形に、題と説明を添えたもの */
export type PluginAchievement = Readonly<{
	name: `${string}:${string}`;
	img: string;
	bg: string | null;
	frame: 'bronze' | 'silver' | 'gold' | 'platinum';
	title: string;
	description: string;
	flavor?: string;
}>;

const LOCAL_NAME = /^[\w.-]{1,64}$/;
const FRAMES: readonly string[] = ['bronze', 'silver', 'gold', 'platinum'];
const COLOR = /^#[0-9a-f]{6}$/i;
const EMOJI = /^\/fluent-emoji\/[0-9a-f]+(-[0-9a-f]+)*\.png$/;
const ASSET = /^client\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/;

/** いま出すプラグインの実績（pluginClients の順・宣言の順） */
export const pluginAchievements = shallowRef<readonly PluginAchievement[]>([]);

let loading: Promise<void> | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function fetchAchievements(): Promise<PluginAchievement[]> {
	const listed = await fetchList(AbortSignal.timeout(5_000));
	if (listed == null) throw new Error('pluginClients is not readable');

	const found = await Promise.all(listed.filter(x => x.state === 'on' && x.achievements.length > 0).map(async client => {
		const texts = await fetchPluginTexts(client.id, client.digest);
		return client.achievements.flatMap((declared): PluginAchievement[] => {
			if (!isRecord(declared)) return [];
			const { name, image, background, frame } = declared;
			if (typeof name !== 'string' || !LOCAL_NAME.test(name) || typeof image !== 'string' || typeof frame !== 'string' || !FRAMES.includes(frame)) return [];
			const img = EMOJI.test(image) ? image : ASSET.test(image) ? assetUrl(client, image) : null;
			const title = pluginText(texts, ['achievements', name, 'title']);
			if (img == null || title == null) return [];
			const colors = Array.isArray(background) && background.length === 2 && background.every(x => typeof x === 'string' && COLOR.test(x)) ? background : null;
			const flavor = pluginText(texts, ['achievements', name, 'flavor']);
			return [{
				name: `${client.id}:${name}`,
				img,
				bg: colors == null ? null : `linear-gradient(0deg, ${colors[0]}, ${colors[1]})`,
				frame: frame as PluginAchievement['frame'],
				title,
				description: pluginText(texts, ['achievements', name, 'description']) ?? '',
				...(flavor == null ? {} : { flavor }),
			}];
		});
	}));
	return found.flat();
}

/** プラグインの実績を読む。fresh なら読み直す。プラグインのないサーバーでは、要求を増やさない。読めなくても投げない */
export function loadPluginAchievements(fresh = false): Promise<void> {
	if (!interactiveUiFromServer || isSafeMode || embeddedList().length === 0) return Promise.resolve();

	if (fresh || loading == null) {
		loading = fetchAchievements().then(list => {
			pluginAchievements.value = list;
		}).catch(err => {
			console.warn('interactive-ui: failed to read the achievements of plugins:', err);
			loading = null;
		});
	}
	return loading;
}

/** 実績の題。引けない名前（消したプラグインの古い通知など）は null。プラグインの分は、読み込んであるものだけ */
export function achievementTitle(name: string): string | null {
	if (name.includes(':')) return pluginAchievements.value.find(x => x.name === name)?.title ?? null;

	const types: Record<string, { title: string; } | undefined> = i18n.ts._achievements._types;
	const key = `_${name}`;
	return Object.hasOwn(types, key) ? types[key]?.title ?? null : null;
}

/** プラグインが宣言した実績を付ける（本体と同じ待ち行列を通る） */
export function claimPluginAchievement(id: string, name: string): void {
	claimAchievement(`${id}:${name}`);
}
