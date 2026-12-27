/**
 * 語彙を知らないレンダラー（cli・webmcp・rest）の出力が、語彙の仕組みと、汎用の属性を足す前（本体の木 9370889 で取った控え unaware.snapshot.json）と、同じこと。
 * 変わってよいのは、JSON Schema に、注釈の鍵（語彙の印 x-misskey-…、項目の役 x-itemprop、値を埋める文言 x-value-text、項目の調子 x-tone）が足されることと、
 * 絵の読み方に流用していた contentMediaType が消えること（項目の役 image へ置き換えた）だけ。注釈の鍵を除いて比べ、足された鍵は、一覧にして見る。
 * 文字の出力（cli）は、1 文字も変わらない。
 * 意図して変えた所は、もう 1 つ: モゴモゴ中の人に、項目「ページ」（利用者のページの場所。項目の役 url）を足した。この項目は、どのレンダラーにも出る（cli の一覧に 1 行、
 * JSON Schema に 1 項目）。比べるときは、この項目を除く（withoutPage）。除いた数も、見る。
 * 見分ける名の回（I1〜I4）で、意図して変えた所:
 * - 注釈の鍵の値が、1 つ増えた（x-itemprop = "identifier"。モゴモゴと、お気に入りの、利用者名）
 * - お気に入りのノートに、項目「ノートのページ」（役 url）を足した（cli に 1 行、JSON Schema に 1 項目。モゴモゴの「ページ」と同じ扱いで、除いて比べる）
 * - お気に入りのノートの「投稿者」が、文字 1 つから、利用者という「もの」（利用者ID・アイコン・名前・利用者名・利用者のページ）に変わった。
 *   cli は、1 行（投稿者: 名前）が、「投稿者:」と、字下げした 6 行（呼び名と、5 項目）になる。webmcp の JSON Schema は、文字の項目が、object（x-entity: user）になる。
 *   rest の OpenAPI は、参照（$ref: #/components/schemas/user）になり、components に user が 1 つ増える。
 *   比べるときは、「もの」を、前の、文字の項目に戻す（authorAsText・authorAsTextLines）。戻した数も、見る
 * どのページにも残る面の回で、意図して変えた所:
 * - 注釈の鍵が、2 つ増えた（値を埋める文言の短い形 x-short-value-text、入力の、いまの値の出どころ x-current）
 * - モゴモゴの宣言に、状態 2 つ（配信中の自分のモゴモゴ onAir・聞いている相手 listening）と、操作 1 つ（音量 setEarsVolume）を足した。これは、どのレンダラーにも出る
 *   （cli のコマンド 3 つ、webmcp のツール 3 つ、rest の経路 3 つ）。自分のモゴモゴと、モゴモゴ中の人を持つ状態が、1 つずつ増えたので、それを指す入力の説明の、
 *   「…にあるもの」「…が返すもの」に、足した状態の名前が、1 つずつ加わる。比べるときは、足したものを除き、説明を、前の形に戻す（withoutPlayer）。除いた数（added）と、戻した数（holder）も、見る
 * アバターの印の回で、意図して変えた所:
 * - 注釈の鍵が、1 つ増えた（Misskey の語彙の、アバターの印 x-misskey-avatarMark = "🎶"。自分のモゴモゴと、モゴモゴ中の人の「モゴモゴ中」に付く）
 * - モゴモゴ中の人に、事実の項目「モゴモゴ中」（live。一覧に居るあいだ、真）を足した。この項目は、どのレンダラーにも出る（cli の一覧に 1 行、JSON Schema に 1 項目）。
 *   比べるときは、この項目を除く（withoutLive・withoutLiveLines）。除いた数（live）も、見る。印（語彙）は、どのレンダラーも、読まない
 * 元に追いつく回 (b2) で、意図して変えた所:
 * - モゴモゴの宣言に、状態 1 つ（このアカウントの決まり account。モゴモゴは出来るが、聞けないときに、真になる事実 1 つ）を足した。どのレンダラーにも出る
 *   （cli のコマンド 1 つ、webmcp のツール 1 つ、rest の経路 1 つ）。足した状態・操作と同じ扱いで、除いて比べる（除いた数 added が、3 → 4）
 * - モゴモゴの宣言に、操作 1 つ（モデレーターが、モゴモゴ中の人のモゴモゴを止める stopAsModerator。確かめつき）を足した。どのレンダラーにも出る（cli のコマンド 1 つ、webmcp のツール 1 つ、rest の経路 1 つ）。
 *   同じ扱いで、除いて比べる（除いた数 added が、4 → 5）
 * 元に追いつく回 (c) で、意図して変えた所:
 * - モゴモゴの宣言から、状態 account を外した（元の 9bf26d94d で、その知らせが消えた）。除いて比べる数 added が、5 → 4（cli のコマンド・webmcp のツール・rest の経路が、1 つずつ減る）
 * 利用者の設定の回 1 で、意図して変えた所:
 * - 注釈の鍵が、1 つ増えた（数の単位 x-unit-text = "分"）。値を埋める文言 x-value-text と、いまの値の出どころ x-current の値が、増えた
 * - モゴモゴの宣言に、状態 2 つ（通知の設定 reminder・statusNotification）と、操作 3 つ（setReminder・setReminderInterval・setStatusNotification）を足した。どのレンダラーにも出る
 *   （cli のコマンド 5 つ、webmcp のツール 5 つ、rest の経路 5 つ）。足した状態・操作と同じ扱いで、除いて比べる（除いた数 added が、4 → 9。rest は、「もの」の形 2 つも数えて 11）
 * 利用者の設定の回 2 で、意図して変えた所:
 * - モゴモゴの宣言に、配信中のお知らせ（状態 reminderNotice）・続いていること（状態 statusNotice）・聞き耳を全部畳む操作（foldAllEars）を足した。
 *   2 つの状態は、本人にだけ（cli に出る。webmcp と rest には出ない）。操作は、どれにも出る。足したものと同じ扱いで、除いて比べる
 *   （除いた数 added: cli は 9 → 12、webmcp は 9 → 10、rest は 11 → 12）
 * 「配信中」を元に合わせる回で、意図して変えた所:
 * - 自分のモゴモゴに、事実の項目「どこかでモゴモゴ中」（listed。サーバーの一覧に自分が居る。アバターの印だけが読む）を足した。足したものと同じ扱いで、除いて比べる
 * 元に残っていた 4 つを足す回で、意図して変えた所:
 * - 状態 3 つ（playback・lookedUp・inputLost）と操作 3 つ（resumePlayback・lookUp・switchToDefaultDevice）を足した。足したものと同じ扱いで、除いて比べる（lookedUp・inputLost・操作 3 つは本人向けで、cli にだけ出る）
 * 聞けないモデレーターが止められるようにした回で、意図して変えた所:
 * - 状態 1 つ（moderatable。管理の利用者のページの口の指す先。本人向けで、cli にだけ出る）を足した。足したものと同じ扱いで、除いて比べる（cli の added が 19 → 20）
 * 待ちを元に合わせる回で、意図して変えた所:
 * - 注釈の鍵が、1 つ増えた（Misskey の語彙の、待ちの事実 x-misskey-wait = true。モゴモゴ中の人の「接続中…」に付く）
 * - モゴモゴ中の人に、事実の項目「接続中…」（connecting。繋いでいる途中のあいだ、真）を足した。「モゴモゴ中」と同じ扱いで、除いて比べる。除いた数（connecting）も、見る
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { annotationsIn, unawareOutputs, withoutAnnotations } from './unaware.fixture.js'

/** @type {Record<string, unknown>} */
const before = JSON.parse(readFileSync(new URL('./unaware.snapshot.json', import.meta.url), 'utf8'))

describe('語彙を知らないレンダラーの出力は、語彙と属性を足す前と同じ', () => {
  test('cli の文字は、足した項目（ページ）の行と、「もの」になった投稿者のほかは、1 文字も変わらない。webmcp のツールと、rest の OpenAPI は、その 2 つと、注釈の鍵を除くと、同じ', async () => {
    const now = await unawareOutputs()
    assert.deepEqual(Object.keys(now), Object.keys(before))
    /** @type {Record<string, Counter>} 出力ごとの、除いた「ページ」の数と、文字に戻した「投稿者」の数と、除いた、足した状態・操作の数と、前の形に戻した、説明の数と、除いた「モゴモゴ中」の数 */
    const changed = {}
    for (const [name, output] of Object.entries(now)) {
      const counter = { page: 0, author: 0, added: 0, holder: 0, live: 0, connecting: 0, listed: 0, confirm: 0 }
      const kept = withoutPlayer(output, counter)
      if (typeof kept === 'string') assert.equal(authorAsTextLines(withoutLiveLines(withoutPageLines(kept, counter), counter), counter), before[name], name)
      else assert.deepEqual(withoutAnnotations(withoutLive(withoutPage(authorAsText(kept, counter), counter), counter)), withoutAnnotations(before[name]), name)
      if (Object.values(counter).some((count) => count > 0)) changed[name] = counter
    }
    assert.deepEqual(changed, {
      // 足したコマンド 10（on-air・listening・set-ears-volume、管理の利用者のページの回の stop-as-moderator、利用者の設定の回の 5 つ、終わりの知らせの ended-notice = 本人向けなので、webmcp と rest には出ない）と、自分のモゴモゴを指す入力 4 つ・モゴモゴ中の人を指す入力 3 つの説明
      'mogomogo cli help': { page: 0, author: 0, added: 20, holder: 7, live: 0, connecting: 0, listed: 0, confirm: 0 },
      // 自分のモゴモゴに足した、アバターの印のための事実（どこかでモゴモゴ中）の行 1 つ
      'mogomogo cli broadcast': { page: 0, author: 0, added: 0, holder: 0, live: 0, connecting: 0, listed: 1, confirm: 0 },
      // 一覧の 2 人ぶんの行（ページと、モゴモゴ中）と、モゴモゴ中の人の形（一覧の項目）の項目
      'mogomogo cli broadcasters': { page: 2, author: 0, added: 0, holder: 0, live: 2, connecting: 2, listed: 0, confirm: 0 },
      // 足したツール 9 つと、同じ 7 つの入力の説明。モゴモゴ中の人の形（一覧の項目）に足した、ページと、モゴモゴ中
      'mogomogo webmcp': { page: 1, author: 0, added: 11, holder: 7, live: 1, connecting: 1, listed: 1, confirm: 0 },
      // 足した経路 9 つと、「もの」の形 2 つ（rest の説明は、状態の名前を言わない）。断りの形に加わった、確かめの断りの種類と、問いの文（確かめつきの操作を、初めて持った）
      'mogomogo rest': { page: 1, author: 0, added: 13, holder: 0, live: 1, connecting: 1, listed: 1, confirm: 2 },
      // 一覧の 1 件のノート（cli）と、ノートの形（いま見えているノートの一覧と、記録の中のノート。rest は、投稿者が、components の user への参照）
      'favorite cli favorites': { page: 1, author: 1, added: 0, holder: 0, live: 0, connecting: 0, listed: 0, confirm: 0 },
      'favorite webmcp': { page: 2, author: 2, added: 0, holder: 0, live: 0, connecting: 0, listed: 0, confirm: 0 },
      'favorite rest': { page: 2, author: 2, added: 0, holder: 0, live: 0, connecting: 0, listed: 0, confirm: 0 },
    })
  })

  test('足した状態と操作（配信中の自分のモゴモゴ・聞いている相手・音量）は、語彙を知らないレンダラーにも出る（cli のコマンド、webmcp のツール、rest の経路）', async () => {
    const now = await unawareOutputs()
    const help = /** @type {string} */ (now['mogomogo cli help'])
    assert.match(help, /^on-air\n {4}モゴモゴ中（状態）$/m)
    assert.match(help, /^listening\n {4}聞き耳を立てている相手（状態）$/m)
    assert.match(help, /^set-ears-volume --user <利用者（broadcaster） の id> --volume <数値 0〜1>\n {4}音量を変える$/m)
    const tools = /** @type {{ name: string, inputSchema: { properties: Record<string, Record<string, unknown>> } }[]} */ (now['mogomogo webmcp'])
    assert.deepEqual(tools.map((tool) => tool.name).filter((name) => /onAir|listening|setEarsVolume/.test(name)), ['mogomogo_onAir', 'mogomogo_listening', 'mogomogo_setEarsVolume'])
    // 音量の入力は、範囲ときざみのある数（標準の minimum・maximum・multipleOf）。いまの値の出どころは、注釈の鍵（読まないレンダラーは、無視する）
    const { volume } = tools.find((tool) => tool.name === 'mogomogo_setEarsVolume')?.inputSchema.properties ?? {}
    assert.deepEqual(volume, { type: 'number', minimum: 0, maximum: 1, multipleOf: 0.01, title: '音量', 'x-current': 'volume' })
    const { paths } = /** @type {{ paths: Record<string, unknown> }} */ (now['mogomogo rest'])
    assert.deepEqual(Object.keys(paths).filter((path) => /onAir|listening|setEarsVolume/.test(path)), ['/states/onAir', '/states/listening', '/operations/setEarsVolume'])
  })

  test('足す前の控えに在る注釈の鍵は、絵の読み方に流用していた contentMediaType だけ', () => {
    const found = annotationsIn(before)
    assert.equal(found.length > 0, true)
    assert.deepEqual(found.filter((line) => !/: contentMediaType = "image\/\*"$/.test(line)), [])
  })

  test('いまの出力の注釈の鍵は、作者が宣言に書いたものだけ（一覧。増やしたら、ここを直す）', async () => {
    const found = new Set(annotationsIn(await unawareOutputs()).map((line) => line.replace(/^.*: /, '')))
    assert.deepEqual([...found].sort(), EXPECTED)
  })
})

/** いまの出力に在る、注釈の鍵と値（どのレンダラーの、どの位置かは、問わない）。操作に付けた語彙の印（present に書いたもの）は、JSON Schema には出ない */
const EXPECTED = [
  // お気に入りの、ノートの項目の役（V3）
  'x-itemprop = "author"',
  'x-itemprop = "content"',
  'x-itemprop = "published"',
  // モゴモゴ（V2）と、お気に入りの投稿者（I3）とノートのページ（I4）。identifier は、見分ける名の回（I2・I3）: 利用者名
  'x-itemprop = "identifier"',
  'x-itemprop = "image"',
  'x-itemprop = "url"',
  'x-misskey-icon = "ti ti-ear"',
  // 途中の知らせの回: つながりの乱れの事実の絵（注意の調子は、前から在る x-tone）
  'x-misskey-icon = "ti ti-refresh"',
  'x-misskey-icon = "ti ti-wifi-off"',
  'x-tone = "warning"',
  'x-value-text = "{n}人が聞き耳を立てています"',
  // どのページにも残る面の回: 人数の短い形と、音量の入力の、いまの値の出どころ
  'x-short-value-text = "{n}人"',
  'x-current = "volume"',
  // アバターの印の回: 自分のモゴモゴと、モゴモゴ中の人の「モゴモゴ中」に付けた、Misskey の語彙の印
  'x-misskey-avatarMark = "🎶"',
  // 待ちを元に合わせる回: モゴモゴ中の人の「接続中…」に付けた、Misskey の語彙の、待ちの事実
  'x-misskey-wait = true',
  // 紹介の窓の回: モゴモゴ中の人の絵に付けた、Misskey の語彙の、利用者の絵の印
  'x-misskey-userPreview = true',
  // 利用者の設定の回 1: 通知の設定の入力の、いまの値の出どころと、間隔の要約の文・単位
  'x-current = "enabled"',
  'x-current = "intervalMinutes"',
  'x-value-text = "{n}分ごと"',
  'x-unit-text = "分"',
].sort()

/** @typedef {{ page: number, author: number, added: number, holder: number, live: number, connecting: number, confirm: number }} Counter */

/**
 * @param {string} text cli の出力
 * @param {{ live: number, connecting: number, listed: number }} counter 除いた行を数える
 * @returns {string} 足した項目（モゴモゴ中の人の「モゴモゴ中」と「接続中…」）の行を除いたもの
 */
function withoutLiveLines(text, counter) {
  return text.split('\n').filter((line) => {
    const added = /^\s*モゴモゴ中: true$/.test(line)
    if (/^\s*どこかでモゴモゴ中: (true|false)$/.test(line)) {
      counter.listed += 1
      return false
    }
    const waiting = /^\s*接続中…: false$/.test(line)
    if (added) counter.live += 1
    if (waiting) counter.connecting += 1
    return !added && !waiting
  }).join('\n')
}

/**
 * @template TValue
 * @param {TValue} value JSON にできる値
 * @param {{ live: number, connecting: number, listed: number }} counter 除いた項目を数える
 * @returns {TValue} 足した項目（モゴモゴ中の人の形 = 利用者名 acct を持つ object の、properties の live と connecting）と、その名前（required と、並びの x-order の中）を、深さを問わず除いた写し
 */
function withoutLive(value, counter) {
  if (Array.isArray(value)) return /** @type {never} */ (value.map((inner) => withoutLive(inner, counter)))
  if (typeof value !== 'object' || value === null) return value
  const record = /** @type {Record<string, unknown>} */ (value)
  const properties = /** @type {Record<string, unknown> | undefined} */ (record.properties)
  const person = typeof properties === 'object' && properties !== null && Object.hasOwn(properties, 'acct')
  // 自分のモゴモゴの「どこかでモゴモゴ中」（listed）は、一覧の項目の 2 つとは別に、どの形からも除く
  const dropped = person ? /** @type {const} */ (['live', 'connecting']).filter((name) => Object.hasOwn(properties, name))
    : typeof properties === 'object' && properties !== null && Object.hasOwn(properties, 'listed') ? /** @type {const} */ (['listed']) : []
  for (const name of dropped) counter[name] += 1
  const added = dropped.length > 0
  return /** @type {never} */ (Object.fromEntries(Object.entries(record).map(([key, inner]) => {
    if (added && key === 'properties') return [key, withoutLive(Object.fromEntries(Object.entries(properties ?? {}).filter(([name]) => !dropped.some((gone) => gone === name))), counter)]
    if (added && (key === 'required' || key === 'x-order') && Array.isArray(inner)) return [key, inner.filter((name) => !dropped.some((gone) => gone === name))]
    return [key, withoutLive(inner, counter)]
  })))
}

/** どのページにも残る面の回に足した、状態と操作の名前（宣言の名前と、cli のコマンドの名前）と、管理の利用者のページの回に足した、操作 1 つ（モデレーターが止める stopAsModerator）と、利用者の設定の回の、状態 2 つと操作 3 つ。元に追いつく回 (b2) に足した状態 account は、追いつく回 (c) で、外した */
const PLAYER = Object.freeze({
  names: ['onAir', 'listening', 'setEarsVolume', 'stopAsModerator', 'reminder', 'setReminder', 'setReminderInterval', 'statusNotification', 'setStatusNotification', 'reminderNotice', 'endedNotice', 'statusNotice', 'foldAllEars', 'playback', 'resumePlayback', 'lookedUp', 'lookUp', 'inputLost', 'switchToDefaultDevice', 'moderatable'],
  commands: ['on-air', 'listening', 'set-ears-volume', 'stop-as-moderator', 'reminder', 'set-reminder', 'set-reminder-interval', 'status-notification', 'set-status-notification', 'reminder-notice', 'ended-notice', 'status-notice', 'fold-all-ears', 'playback', 'resume-playback', 'looked-up', 'look-up', 'input-lost', 'switch-to-default-device', 'moderatable'],
  schemas: ['reminderSettings', 'statusNotificationSettings', 'reminderNotice', 'endedNotice', 'statusNotice', 'inputLost'],
})

/**
 * @template TValue
 * @param {TValue} output 出力（cli の文字、webmcp のツールの並び、rest の OpenAPI）
 * @param {Pick<Counter, 'added' | 'holder' | 'confirm'>} counter 除いた数と、戻した数を数える
 * @returns {TValue} 足した状態と操作（cli のコマンドの段、webmcp のツール、rest の経路）を除き、ものを指す入力の説明から、足した状態の名前を除いた写し。
 *   rest は、確かめつきの操作が 1 つでも在ると、どの経路も指す、断りの形（components の Failure）に、断りの種類 confirmation_required と、問いの文 question が加わる。その 2 つも、除く（confirm に数える）
 */
function withoutPlayer(output, counter) {
  /** @param {string} text @returns {string} 「…、足した状態 にあるもの」「…、足した状態 が返すもの」を、前の形に */
  const heldBefore = (text) => text.replace(/(broadcast、on-air|broadcasters、listening(?:、looked-up)?(?:、moderatable)?)( にあるもの)|(mogomogo_broadcast、mogomogo_onAir|mogomogo_broadcasters、mogomogo_listening)( が返すもの)/g, (_all, cliHolder, cliRest, toolHolder, toolRest) => {
    counter.holder += 1
    return `${(cliHolder ?? toolHolder).split('、')[0]}${cliRest ?? toolRest}`
  })
  if (typeof output === 'string') {
    // コマンドの段は、空の行で区切られている。足したコマンドの段を、手前の空の行ごと除く
    const kept = output.split('\n\n').filter((block) => {
      const added = PLAYER.commands.some((command) => block === command || block.startsWith(`${command}\n`) || block.startsWith(`${command} `))
      if (added) counter.added += 1
      return !added
    })
    return /** @type {never} */ (heldBefore(kept.join('\n\n')))
  }
  if (Array.isArray(output)) {
    return /** @type {never} */ (output.flatMap((/** @type {{ name: string, description: string }} */ tool) => {
      if (PLAYER.names.some((name) => tool.name === `mogomogo_${name}`)) {
        counter.added += 1
        return []
      }
      return [{ ...tool, description: heldBefore(tool.description) }]
    }))
  }
  const document = /** @type {{ paths?: Record<string, unknown>, components?: { schemas?: { Failure?: { properties?: Record<string, { enum?: string[] }> } } } }} */ (output)
  if (document.paths === undefined) return output
  // 足した状態の「もの」の形（components の schemas）も、除く
  const schemas = Object.fromEntries(Object.entries(document.components?.schemas ?? {}).filter(([name]) => {
    const added = PLAYER.schemas.includes(name)
    if (added) counter.added += 1
    return !added
  }))
  if (document.components !== undefined) document.components.schemas = schemas
  const refusal = document.components?.schemas?.Failure?.properties
  /** @type {Record<string, unknown>} 断りの形から、確かめの断りの種類と、問いの文を除いたもの（在れば） */
  let components = {}
  if (refusal?.question !== undefined && refusal.code?.enum?.includes('confirmation_required') === true) {
    counter.confirm += 2
    const { question: _question, ...properties } = refusal
    components = { components: { ...document.components, schemas: { ...document.components?.schemas, Failure: { ...document.components?.schemas?.Failure, properties: { ...properties, code: { ...refusal.code, enum: refusal.code.enum.filter((code) => code !== 'confirmation_required') } } } } } }
  }
  return /** @type {never} */ ({ ...document, ...components, paths: Object.fromEntries(Object.entries(document.paths).filter(([path]) => {
    const added = PLAYER.names.some((name) => path === `/states/${name}` || path === `/operations/${name}`)
    if (added) counter.added += 1
    return !added
  })) })
}

/**
 * @param {string} text cli の出力
 * @param {{ page: number }} counter 除いた行を数える
 * @returns {string} 足した項目（モゴモゴ中の人の「ページ」、お気に入りのノートの「ノートのページ」）の行を除いたもの
 */
function withoutPageLines(text, counter) {
  return text.split('\n').filter((line) => {
    const added = /^\s*(ページ: https:\/\/honisskey\.invalid\/@|ノートのページ: https:\/\/misskey\.invalid\/notes\/)/.test(line)
    if (added) counter.page += 1
    return !added
  }).join('\n')
}

/**
 * @param {string} text cli の出力
 * @param {{ author: number }} counter 戻した数を数える
 * @returns {string} 「投稿者:」と、字下げした行（呼び名と、利用者の項目）を、前の 1 行（投稿者: 名前）に戻したもの
 */
function authorAsTextLines(text, counter) {
  return text.replace(/^( *)投稿者:\n\1 {2}(.+)\n(?:\1 {2}.+\n)*/gm, (_block, indent, name) => {
    counter.author += 1
    return `${indent}投稿者: ${name}\n`
  })
}

/** 前の、投稿者の項目（名前の文字） */
const AUTHOR_BEFORE = Object.freeze({ type: 'string', title: '投稿者' })

/**
 * @template TValue
 * @param {TValue} value JSON にできる値
 * @param {{ author: number }} counter 戻した数を数える
 * @returns {TValue} 投稿者の「もの」（x-entity が user の object か、components の user への参照）を、前の、文字の項目に戻し、components の user を除いた写し
 */
function authorAsText(value, counter) {
  if (Array.isArray(value)) return /** @type {never} */ (value.map((inner) => authorAsText(inner, counter)))
  if (typeof value !== 'object' || value === null) return value
  const record = /** @type {Record<string, unknown>} */ (value)
  if (record['x-entity'] === 'user' || record.$ref === '#/components/schemas/user') {
    counter.author += 1
    return /** @type {never} */ ({ ...AUTHOR_BEFORE })
  }
  return /** @type {never} */ (Object.fromEntries(Object.entries(record).filter(([key, inner]) => !(key === 'user' && typeof inner === 'object' && inner !== null && Reflect.get(inner, 'x-entity') === 'user'))
    .map(([key, inner]) => [key, authorAsText(inner, counter)])))
}

/**
 * @template TValue
 * @param {TValue} value JSON にできる値
 * @param {{ page: number }} counter 除いた項目を数える
 * @returns {TValue} 足した項目（役が url の、properties の url）と、その名前（required と、並びの x-order の中）を、深さを問わず除いた写し
 */
function withoutPage(value, counter) {
  if (Array.isArray(value)) return /** @type {never} */ (value.map((inner) => withoutPage(inner, counter)))
  if (typeof value !== 'object' || value === null) return value
  const record = /** @type {Record<string, unknown>} */ (value)
  const properties = /** @type {Record<string, Record<string, unknown>> | undefined} */ (record.properties)
  const added = typeof properties === 'object' && properties !== null && properties.url?.['x-itemprop'] === 'url'
  if (added) counter.page += 1
  return /** @type {never} */ (Object.fromEntries(Object.entries(record).map(([key, inner]) => {
    if (added && key === 'properties') return [key, withoutPage(Object.fromEntries(Object.entries(properties).filter(([name]) => name !== 'url')), counter)]
    if (added && (key === 'required' || key === 'x-order') && Array.isArray(inner)) return [key, inner.filter((name) => name !== 'url')]
    return [key, withoutPage(inner, counter)]
  })))
}
