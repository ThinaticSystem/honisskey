/**
 * 作者の操作感プレビューが、本家の部品の代わり（shims）で描いている所と、プレビューの枠の事情の、一覧。プレビューを動かして取った控えを、「本家の部品なら、こう出る」に、読み替える。
 * 読み替えは、どれも、ソースの読み（動かして取ったものではない）。読んだ所は、代わりの側（shim）と、本家の側（real）の、ファイル・その行に在る文字で持つ。
 * source.test.js が、固定した木に、その文字が在ることを確かめる（元が変わると、落ちる）。
 * - プレビューは、元の 22dfe770f で、消えた。代わりの側（shim）は、プレビューが在る最後のコミット（PREVIEW_COMMIT）の木から、本家の側（real）は、固定した木の先頭から読む
 * - shim の file は、元の木の packages/frontend/mogomogo-preview/ から。real の file は、packages/frontend/src/ から
 *   （MkRadios・MkFolder・MkInfo・MkTip・MkDialog の template は、フォークの木 = Misskey 2026.9.0 のものと、同じ）
 * - 合わせる先は、本家の部品（プレビューの代わりの部品では、ない）。ただし、本家の部品より、こちらのほうが、読み上げ・キーボードに正しい所は、合わせない（plugin-mogomogo/differences.json に、わけを書く）
 * - 読みでは決められなかったので、読み替えていないもの（控えのまま）: 本家の MkRadios の中の、見えないラジオボタン（input type="radio"）が、Tab で止まるか・支援技術にどう出るか、
 *   本家の誤りの窓を閉じたあとの、フォーカスの行き先
 */

/**
 * @typedef {import('./walk.fixture.js').Channels} Channels
 * @typedef {{ file: string, has: string }} Anchor
 * @typedef {object} Shim
 * @property {string} name 代わりの部品（か、枠の事情）の名前
 * @property {Anchor} shim プレビューの側
 * @property {Anchor} real 本家の側
 * @property {string} differs 違い
 * @property {(channels: Channels) => void} correct 控え（の写し）を、本家の部品の出方に、書き換える
 */

/** 元の木で、作者の操作感プレビューが在る、最後のコミット（控えを取る相手。次のコミット 22dfe770f で、プレビューは消えた） */
export const PREVIEW_COMMIT = 'd9be77287e2fe239db4bba583af50e7dfc437f9c'

const CHANNEL_LABELS = ['L', 'R', 'L+R(モノラル)', 'L+R(ステレオ)']
const DEVICE = '入力デバイス'
const DEFAULT_DEVICE = '既定のデバイス'
const GOT_IT = 'わかった'
const ROW_BUTTON = /^button (KT|kt)\(/

/** @param {Channels} channels @param {string} suffix @returns {[string, string[]][]} 名前が、その語で終わる控え */
const ending = (channels, suffix) => Object.entries(channels).filter(([name]) => name.endsWith(suffix))
/** @param {string[]} list @param {(item: string) => boolean} after @param {(item: string) => string} added after に合う要素の、次に、足す */
function insertAfter(list, after, added) {
  for (let index = list.length - 1; index >= 0; index -= 1) if (after(list[index])) list.splice(index + 1, 0, added(list[index]))
}
/** @param {string[]} list @param {(item: string) => string} change */
const rewrite = (list, change) => { list.splice(0, list.length, ...list.map(change)) }
/** @param {Channels} channels @param {string} scene @returns {string[]} その場面の、行の利用者の名前（@ を除いた利用者名。上から） */
const accts = (channels, scene) => (channels[`${scene}／文字`] ?? []).filter((line) => line.startsWith('@')).map((line) => line.slice(1))

/**
 * 行ごとに、利用者のページへのリンク（行の絵）を足す。行の口（聞く・聞くのをやめる）が、行の数だけ在れば、その手前に。行に口が 1 つも無ければ（聞けない利用者の場面）、終わりに、上から。
 * @param {string[]} list 口か、Tab の止まる所
 * @param {readonly string[]} users 行の利用者名（上から）
 * @throws 口の在る行と、無い行が混ざっているとき（どこへ足すかを、決めていない）
 */
function linkRows(list, users) {
  const buttons = list.filter((item) => ROW_BUTTON.test(item)).length
  if (buttons === 0) {
    list.push(...users.map((user) => `link ${user}`))
    return
  }
  if (buttons !== users.length) throw new Error(`行の口の数（${buttons}）が、行の数（${users.length}）と合いません。本家の部品への読み替えを、決めていない場面です`)
  let row = 0
  for (let index = 0; index < list.length; index += 1) {
    if (!ROW_BUTTON.test(list[index])) continue
    list.splice(index, 0, `link ${users[row]}`)
    row += 1
    index += 1
  }
}

/** @type {readonly Shim[]} */
export const SHIMS = Object.freeze([
  {
    name: 'MkRadios（送るチャンネルの選択肢）',
    shim: { file: 'shims/components/MkRadios.vue', has: 'role="radio"' },
    real: { file: 'components/MkRadios.vue', has: 'role="checkbox"' },
    differs: '代わりは、選択肢を button に role="radio" で描く。本家は、div に role="checkbox" と aria-checked を付け、中に、名前の無い input type="radio" を置く',
    correct: (channels) => {
      for (const [, list] of ending(channels, '／口')) rewrite(list, (item) => (CHANNEL_LABELS.some((label) => item === `radio ${label}` || item === `radio ${label} [checked]`) ? item.replace(/^radio/, 'checkbox') : item))
    },
  },
  {
    name: 'MkRadios（選択肢を、押せなくする）',
    shim: { file: 'shims/components/MkRadios.vue', has: 'defineProps<{ options: { value: any; label?: string; }[]; }>();' },
    real: { file: 'components/MkRadios.vue', has: ':aria-disabled="option.disabled"' },
    differs: 'ページは、始める・止める途中と、入力を替える途中に、送るチャンネルの選択肢を、押せなくする（pages/mogomogo.vue:172 の disabled: isInputLocked.value）。代わりは、disabled を受け取らず、押せるまま。本家は、選択肢に aria-disabled を付け、中の input を disabled にする',
    correct: (channels) => {
      // 始める口・止める口が、待ちの印を出している相（元の status が starting・stopping。isInputLocked が真）に、選択肢が押せないことを足す
      for (const name of ['待ち／始める', '待ち／止める']) rewrite(channels[name] ?? [], (state) => (/^button モゴモゴ(する|をやめる) \[押せない\] \[待ちの印\]$/.test(state) ? `${state} | 選択肢: 押せない` : state))
    },
  },
  {
    name: 'MkButton（待ちのあいだの口）',
    shim: { file: 'shims/components/MkButton.vue', has: '<span v-if="wait" :class="$style.spinner"><i class="ti ti-loader-2"></i></span>' },
    real: { file: 'components/MkButton.vue', has: 'disabled: props.disabled || props.wait,' },
    differs: '代わりは、wait のあいだ、口の中に、待ちの印（ti-loader-2）を出す。本家は、口を押せなくして（薄くなる）、マウスの形を「待ち」にするだけで、待ちの印は、出さない（components/MkButton.vue:302。本物の honisskey を動かした控え plugin-mogomogo/honisskey/record.json の「待ち」でも、出ていない）',
    correct: (channels) => {
      // 上の MkRadios の読み替え（待ちの印を出している相に、選択肢が押せないことを足す）の、あとで
      for (const [name, list] of Object.entries(channels)) if (name.startsWith('待ち／')) rewrite(list, (state) => state.replaceAll(' [押せない] [待ちの印]', ' [押せない]'))
    },
  },
  {
    name: 'MkTip（ヒントの箱）',
    shim: { file: 'shims/components/MkTip.vue', has: '{{ i18n.ts.gotIt }}</button></div>' },
    real: { file: 'components/global/MkTip.vue', has: '<button class="_button" style="padding: 8px; margin-left: 4px;" @click="showMenu"><i class="ti ti-dots"></i></button>' },
    differs: '代わりには、「わかった」の隣の「…」（名前の無いボタン。押すと、全てのヒントを隠す項目のメニュー）が無い。閉じたことも、ページを開いているあいだだけ覚える（本家は、アカウントの設定）',
    correct: (channels) => {
      for (const [, list] of ending(channels, '／口')) insertAfter(list, (item) => item === `button ${GOT_IT}`, () => 'button')
      for (const [, list] of ending(channels, '／絵')) insertAfter(list, (item) => item === `ti-check @ button ${GOT_IT}`, () => 'ti-dots @ button')
      for (const [, list] of ending(channels, '／Tab の止まる所')) insertAfter(list, (item) => item === `button ${GOT_IT}`, () => 'button')
    },
  },
  {
    name: 'MkFolder（入力の機器の折りたたみ）',
    shim: { file: 'shims/components/MkFolder.vue', has: '<span :class="$style.suffix"><slot name="suffix"></slot></span>' },
    real: { file: 'components/MkFolder.vue', has: '<slot name="caption"></slot>' },
    differs: '代わりには、見出しの下の 1 行（caption）の置き場所が無く、いま選んでいる機器の名前が、出ない。本家は、出す（ボタンの名前にも入る）。本家は、外側の div に role="group" と aria-expanded を付ける',
    correct: (channels) => {
      // 取った場面では、どれも、既定の機器を選んでいる
      for (const [, list] of ending(channels, '／文字')) insertAfter(list, (item) => item === DEVICE, () => DEFAULT_DEVICE)
      for (const [, list] of ending(channels, '／口')) {
        const at = list.indexOf(`button ${DEVICE}`)
        if (at !== -1) list.splice(at, 1, 'group', `button ${DEVICE} ${DEFAULT_DEVICE}`)
      }
      for (const [, list] of [...ending(channels, '／絵'), ...ending(channels, '／Tab の止まる所')]) rewrite(list, (item) => (item.endsWith(`button ${DEVICE}`) ? `${item} ${DEFAULT_DEVICE}` : item))
      for (const [, list] of ending(channels, '／押したあとのフォーカス')) rewrite(list, (item) => (item.endsWith(`Enter: button ${DEVICE}`) ? `${item} ${DEFAULT_DEVICE}` : item))
    },
  },
  {
    name: 'MkAvatar（行の、利用者の絵）',
    shim: { file: 'shims/components/MkAvatar.vue', has: '<span :class="$style.root" :title="`@${user.username}`">' },
    real: { file: 'components/global/MkAvatar.vue', has: '<component :is="link ? MkA : \'span\'" v-user-preview="preview ? user.id : undefined"' },
    differs: '代わりは、いつも span。本家は、link が付いていれば（行の絵: MkMogomogoUserRow.vue）、その利用者のページへのリンク（名前は、title の利用者名）で、乗せると、利用者の小窓が出る',
    correct: (channels) => {
      for (const [name, list] of [...ending(channels, '／口'), ...ending(channels, '／Tab の止まる所')]) {
        // Tab の止まる所は、止まっている場面で取っている
        linkRows(list, accts(channels, name.startsWith('キーボード') ? '止まっている' : name.split('／')[0]))
      }
      for (const [name, list] of ending(channels, '／絵')) {
        const users = accts(channels, name.split('／')[0])
        // 口の外の絵は、自分のもの（節が出ているときだけ。リンクでは、ない）と、行のもの（上から）。行の数より多ければ、先頭が、自分のもの
        let picture = list.filter((item) => item === 'img').length > users.length ? -1 : 0
        let user = ''
        rewrite(list, (item) => {
          if (item === 'img') {
            picture += 1
            user = picture === 0 ? '' : users[picture - 1] ?? ''
            return user === '' ? item : `img @ link ${user}`
          }
          return item === '飾りの箱' && user !== '' ? `飾りの箱 @ link ${user}` : item
        })
      }
    },
  },
  {
    name: 'MkAvatar（浮いたプレイヤーの、聞いている相手の絵）',
    shim: { file: 'shims/components/MkAvatar.vue', has: '<span :class="$style.root" :title="`@${user.username}`">' },
    real: { file: 'components/MkMogomogoPlayer.vue', has: '<MkAvatar :class="$style.avatar" :user="ears.host" link/>' },
    differs: '代わりは、いつも span。本家は、浮いたプレイヤーの、聞いている相手の絵に link を付けていて、その利用者のページへのリンク（名前は、title の利用者名）になる。自分の絵は、link が無く、リンクでない',
    correct: (channels) => {
      for (const [name, list] of ending(channels, '／ページの外')) {
        // 名前から、利用者名へ（その場面の、行の文字: 名前の次の行が、@ 利用者名）
        const lines = channels[`${name.split('／')[0]}／文字`] ?? []
        const usernames = new Map(lines.flatMap((line, index) => (line.startsWith('@') && index > 0 ? [[lines[index - 1], line.slice(1)]] : [])))
        // 聞いている相手の行の文字（名前と、下の行）の手前に、絵のリンクを足す
        for (let index = list.length - 1; index >= 0; index -= 1) {
          const found = /^text: (\S+) /.exec(list[index])
          const username = found === null ? undefined : usernames.get(found[1])
          if (username !== undefined) list.splice(index, 0, `link "${username}"`)
        }
      }
    },
  },
  {
    name: 'os.alert（誤りの窓。本家は MkDialog）',
    shim: { file: 'App.vue', has: '<button class="_button" :class="[$style.dialogButton, $style.dialogOk]" @click="closeAlert">{{ i18n.ts.ok }}</button>' },
    real: { file: 'components/MkDialog.vue', has: ':autofocus="!input && !select" :disabled="okButtonDisabledReason != null" @click="ok">{{ okText ?? ((showCancelButton || input || select) ? i18n.ts.ok : i18n.ts.gotIt) }}</MkButton>' },
    differs: '代わりは、role="dialog" の箱に、書体の絵（ti-alert-circle）と「OK」。フォーカスは、移さず、Esc でも閉じない。本家は、役割の無い箱に、図（MkSystemIcon）と「わかった」で、開くと、そのボタンにフォーカスが移り、Esc で閉じる',
    correct: (channels) => {
      const swap = (/** @type {string} */ name, /** @type {Record<string, string | null>} */ table) => {
        const list = channels[name]
        if (list !== undefined) list.splice(0, list.length, ...list.flatMap((item) => (Object.hasOwn(table, item) ? (table[item] === null ? [] : [/** @type {string} */ (table[item])]) : [item])))
      }
      swap('誤り／窓の文字', { OK: GOT_IT })
      swap('誤り／窓の口', { dialog: null, 'button OK': `button ${GOT_IT}` })
      swap('誤り／窓の絵', { 'ti-alert-circle': 'svg' })
      swap('誤り／フォーカスと、やり直し', { '窓が開いたとき: body': `窓が開いたとき: button ${GOT_IT}`, 'Esc で: 閉じない': 'Esc で: 閉じる' })
    },
  },
  {
    name: '実績の要求（プレビューの枠の事情）',
    shim: { file: 'index.html', has: "addEventListener('unhandledrejection', e => show('エラー: ' + describe(e.reason)));" },
    real: { file: 'utility/achievements.ts', has: "misskeyApi('i/claim-achievement', { name: type });" },
    differs: 'ページは、始めたとき・聞いたときに、実績（i/claim-achievement）を送る。プレビューの偽のバックエンド（fake/backend.ts）は、その名前を知らず、断る（NO_SUCH_ENDPOINT）。プレビューの枠（index.html）は、だれも受けなかった拒否を、読み上げへ知らせる箱に「エラー: …」と出す。本家は、要求が通り、この文は出ない（初めてのときは、実績の知らせが出る）',
    correct: (channels) => {
      const list = channels['読み上げへの知らせ／歩の全部']
      if (list !== undefined) list.splice(0, list.length, ...list.filter((line) => !/^(エラー: NO_SUCH_ENDPOINT ?)+$/.test(line)))
    },
  },
  {
    name: '流れてくる更新（プレビューの枠の事情）',
    shim: { file: 'shims/store.ts', has: 'mogomogoChannelModes: {} as Record<string, ChannelMode>,' },
    real: { file: 'pages/mogomogo.vue', has: 'await initMogomogo({ stream: store.s.realtimeMode ? useStream() : null }).catch(() => {});' },
    differs: 'プレビューの保存場所の代わりには realtimeMode が無く、ページは、流れてくる更新に繋がない。一覧は、60 秒ごとの読み直しで変わり、並びは、サーバーの順。本家（realtimeMode が入のとき）は、始めた人が、すぐ、先頭に入る（utility/mogomogo/users.ts の applyEvent）',
    correct: (channels) => {
      const list = channels['だれかが始めた／文字']
      const before = accts(channels, '止まっている')
      if (list === undefined) return
      const from = list.findIndex((line) => line.startsWith('@')) - 1
      /** @type {string[][]} 行ごとの 3 行（名前・利用者名・口の文字） */
      const rows = []
      for (let index = from; index + 2 < list.length; index += 3) rows.push(list.slice(index, index + 3))
      const joined = rows.filter((row) => !before.includes(row[1].slice(1)))
      const stayed = before.flatMap((acct) => rows.filter((row) => row[1] === `@${acct}`))
      list.splice(from, list.length - from, ...[...joined, ...stayed].flat())
      // 行の絵のリンク（上の MkAvatar の読み替えが、控えの並びで足したもの）も、同じ並びにする。行の口の文字が、どの行も同じ場面でだけ、利用者名を、並びの順に置き直せる
      if (new Set(rows.map((row) => row[2])).size > 1) throw new Error('行の口の文字が、行ごとに違います。流れてくる更新の読み替えで、口と絵の並びを、決めていない場面です')
      const [was, now] = [rows, [...joined, ...stayed]].map((order) => order.map((row) => row[1].slice(1)))
      for (const name of ['だれかが始めた／口', 'だれかが始めた／絵']) {
        rewrite(channels[name] ?? [], (item) => {
          const at = was.findIndex((user) => item === `link ${user}` || item.endsWith(` @ link ${user}`))
          return at === -1 ? item : `${item.slice(0, item.length - was[at].length)}${now[at]}`
        })
      }
    },
  },
])

/**
 * @param {Channels} channels プレビューを動かして取った控え
 * @returns {Channels} 本家の部品なら、こう出る、に読み替えたもの（写し。元は、変えない）
 */
export function asRealComponents(channels) {
  /** @type {Channels} */
  const copy = Object.fromEntries(Object.entries(channels).map(([name, list]) => [name, [...list]]))
  for (const shim of SHIMS) shim.correct(copy)
  return copy
}