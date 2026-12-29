/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// プラグインが名乗る経路（path）と、開く経路（as。管理者が、重なりを避けて選んだ物）の読み替え
// プラグインの中の呼び名と、保存の鍵は、いつも path。画面の URL だけが as になる

/** nirax は空の区切りを捨てて比べる（`/a` と `/a/` は同じページ）ので、持ち主の表の鍵も同じにする */
export const routeKey = (path: string): string => '/' + path.split('/').filter(x => x !== '').join('/');

/** 経路に登録してよい形。`//…` と `\` はブラウザーが外のサイトと読みうる。制御文字は URL の解釈で消える。`:` と `(` は nirax の引数の書き方 */
export function isPagePath(path: unknown): path is string {
	return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !/[\\:(]/.test(path) && ![...path].some(x => x < ' ' || x === '\u007f');
}

/** 一覧（pluginClients）の 1 ページ。title は `_manifest.names` の鍵 */
export type ClientPage = Readonly<{ path: unknown; replace: boolean; as?: unknown; title?: string; }>;

/** プラグインが path と呼ぶページ。名乗っていなければ null */
export function declaredPageOf(pages: readonly ClientPage[], path: unknown): ClientPage | null {
	if (!isPagePath(path)) return null;
	const key = routeKey(path);
	return pages.find(page => isPagePath(page.path) && routeKey(page.path) === key) ?? null;
}

/** そのページを開く経路。as が無ければ path */
export const openedPathOf = (page: ClientPage): unknown => page.as ?? page.path;

/** クライアントの中のパス（問い合わせと # より後が付いていてもよい）を、開く経路へ読み替える。名乗っていないパスは、そのまま */
export function translatePath(pages: readonly ClientPage[], target: string): string {
	const rest = target.search(/[?#]/);
	const path = rest < 0 ? target : target.slice(0, rest);
	const page = declaredPageOf(pages, path);
	if (page == null) return target;
	const opened = openedPathOf(page);
	if (!isPagePath(opened) || routeKey(opened) === routeKey(path)) return target;
	return opened + (rest < 0 ? '' : target.slice(rest));
}
