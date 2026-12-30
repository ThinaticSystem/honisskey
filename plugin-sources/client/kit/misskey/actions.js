/**
 * ものの操作の並び。行（row.js）と、ものに添えた面（attached.js）が、同じ決まりで出す:
 * - 呼び出し元に許されていない操作（断りの種類が not_permitted）の口は、出さない（本家は、できない人には、口を見せない）
 * - 排他な操作の組（済むと、反対の側に替わる操作）は、待ちの窓を、出さない（済んだ印も、出さない）。待ちのあいだは、口を薄くして、押せなくするだけ（本家の MkButton の wait。待ちの印は、出さない）。
 *   済んだことは、読み上げへ知らせる（宣言の done の文）。口が、反対の側に替わったら、フォーカスを、替わった口へ移す
 * - 組の口は、事実に従う（実行の途中かでは、決めない）: 実行の途中に、事実が先に替わったら（状態の持ち主が、外から届く変化で、先に知らせた）、替わった側の口は、すぐ押せる
 *   （やめて、すぐ押し直す。繋いでいる途中に、やめる）。待ちになるのは、実行している操作そのものの口と、その操作が済んだのに、いまの側が、まだ分からないあいだの、同じ口と、
 *   ものが、待ちの事実（Misskey の語彙の wait を付けた真偽が、真）を持つあいだの、出ている側の口（ものに添えた面 attached.js も、同じ）
 * - 出していない側の操作の箱は、並びの空きを取らない（置いたままにするのは、その操作の、誤りの窓を出すため）。中身（呼び名・項目）が 1 つも無い箱も、空きを取らない
 */
import { INLINE_WAIT } from './course.js'
import { onOpenOf, waitOf } from './vocabulary.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').Content} Content
 * @typedef {import('msie/adapter/dom.contract.js').FormRequirement} FormRequirement
 * @typedef {import('msie/adapter/dom.contract.js').ThingRequirement} ThingRequirement
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 */

/**
 * 行の操作の並びを描いたあと、フォーカスのある口が、もう出ていない側（排他な組の、反対の側に替わった）に在れば、フォーカスを、いちばん近い、いま出ている口へ移す。
 * 窓を閉じた後のフォーカスは、ホストの窓が戻す。待ちを口で示す操作は窓を開かないので、描くときにここで見る。
 * Lit の ref には、描くたびに、新しい関数で包んで渡す（同じ関数のままだと、初めの 1 度しか、呼ばれない）
 * @param {Element | undefined} holder 操作の並び
 */
function keepFocus(holder) {
  if (!(holder instanceof HTMLElement)) return

  const root = holder.getRootNode()
  if (!(root instanceof ShadowRoot || root instanceof Document)) return

  // 描く前に、フォーカスのある口の箱を覚える（この関数は、箱のクラスが書き換わる前に、呼ばれる）
  const slot = root.activeElement?.closest('.mk-row-actions > *') ?? null
  if (slot === null || slot.parentElement !== holder) return

  // 箱の中の部品（反対の側の口）が描き終わってから、見る。覚えた箱が、もう出ていない側になっていて、フォーカスが、ほかへ移っていなければ、移す
  requestAnimationFrame(() => {
    const active = root.activeElement
    if (slot.classList.contains('mk-away') && (active === null || slot.contains(active))) focusNearest(slot)
  })
}

/** @param {Element} slot もう出ていない側の箱。いちばん近い、いま出ている箱の口へ、フォーカスを移す */
function focusNearest(slot) {
  const slots = [...(slot.parentElement?.children ?? [])]
  const here = slots.indexOf(slot)
  const next = slots.filter((other) => !other.classList.contains('mk-away'))
    .sort((one, other) => Math.abs(slots.indexOf(one) - here) - Math.abs(slots.indexOf(other) - here))
    .map((other) => other.querySelector('button:not(:disabled)')).find((button) => button !== null)
  if (next instanceof HTMLElement) next.focus()
}

/**
 * @param {Content} content ものの中身
 * @returns {boolean} ものが、待ちの事実（Misskey の語彙の wait を付けた真偽の項目が、真）を持つか。行・ものに添えた面・どのページにも残る面（persistent.js）が、同じ読みで、口を待ちにする
 */
export const hasWaitingFact = (content) =>
  content.form === 'pairs' && content.pairs.some((pair) => pair.content.form === 'boolean' && pair.content.value && waitOf(pair))

/**
 * @param {ThingRequirement['exclusive']} exclusive ものの、排他な操作の組
 * @returns {Set<string>} 出さない側の操作の名前。いまの側が分からない組は、どれも出す
 */
export const hiddenSides = (exclusive = []) =>
  new Set(exclusive.flatMap((set) => (set.current === null ? [] : set.members.filter((member) => member !== set.current))))

/**
 * @param {readonly FormRequirement[]} actions ものの操作
 * @returns {Set<string>} 選択肢の折りたたみを開いた時に実行する操作（語彙の onOpen）の名前。口は出さず、フォームを、誤りの窓のために置いて、選択肢の部品（choice.js）が送る
 */
export const openedByChoice = (actions) => new Set(actions.flatMap((action) => action.fields.flatMap((field) => onOpenOf(field.shape) ?? [])))

/** @type {WeakMap<HTMLElement, Map<string, string>>} ものの操作を並べる部品の要素から、排他な組（事実の名前）ごとの、最後に分かっていた側（操作の名前）へ */
const lastSides = new WeakMap()
/** @type {WeakMap<HTMLElement, Map<string, string>>} ものの操作を並べる部品の要素から、排他な組（事実の名前）ごとの、ここで実行した操作（いまの側が、また分かるまで、覚える）へ */
const lastRan = new WeakMap()

/**
 * ものの操作の並び。行（もの）と、ものに添えた面（attached.js）が、同じ決まりで出す: 呼び出し元に許されていない操作の口は、出さない。排他な操作の組は、いまの側だけを出し、
 * 待ちは、口で示す（窓は、出さない）。口は、事実に従う（組のほかの操作が、実行の途中でも、替わった側の口は、押せる）。口が、反対の側に替わったら、フォーカスを、替わった口へ移す。
 * @param {ThingRequirement} requirement
 * @param {Pick<Tools, 'html' | 'nothing' | 'repeat' | 'ref' | 'draw' | 'host'>} tools
 * @param {(action: FormRequirement) => readonly string[]} [more] 操作を置く箱に、足すクラス（置かれる所ごとの見た目のため）
 * @returns {{ drawn: unknown, stacked: boolean }} drawn は、操作の並び（出す操作が無ければ、何も）。stacked は、入力のある操作を持つか（行は、操作を、中身の下に、縦に並べる）
 */
export function actionsOf(requirement, tools, more = () => []) {
  const { html, nothing, repeat, ref, draw, host } = tools
  // 呼び出し元に許されていない操作の口は、出さない
  const actions = requirement.actions.filter((action) => action.run.refusal?.code !== 'not_permitted')
  const sets = requirement.exclusive ?? []
  const known = lastSides.get(host) ?? new Map()
  lastSides.set(host, known)

  /** @type {Map<string, string | null>} 組ごとの、出す側。いまの側が、まだ分からないあいだ（済んだあと、事実を読み直している途中）は、前に分かっていた側のまま */
  const sides = new Map(sets.map((set) => {
    if (set.current !== null) known.set(set.key, set.current)
    return [set.key, set.current ?? (set.undetermined ? known.get(set.key) ?? null : null)]
  }))

  const away = new Set(sets.flatMap((set) => (sides.get(set.key) == null ? [] : set.members.filter((member) => member !== sides.get(set.key)))))
  const onOpen = openedByChoice(requirement.actions)
  // 排他な操作の組（済むと、反対の側に替わる）は、待ちの窓を出さない（口を、押せなくするだけ）
  const flipping = new Set(sets.flatMap((set) => set.members))

  // 口は、事実に従う（実行の途中かでは、決めない）: 実行の途中に、事実が先に替わったら、替わった側の口は、すぐ押せる。いまの側を、読み直している途中も、前に分かっていた側の口を、押せる
  // （実行のときに、コアが、読んでから確かめる）。待ちを出すのは、実行している操作そのものの口（フォームの busy）と、次の 2 つの、出ている側の口:
  // - その口の操作を、ここで実行して、済んだのに、いまの側が、まだ分からない（事実が替わるのを、1 度も見ていない。もう 1 度押させない）
  // - ものが、待ちの事実（Misskey の語彙の wait。真の真偽）を持つ
  const ran = lastRan.get(host) ?? new Map()
  lastRan.set(host, ran)

  for (const set of sets) {
    const running = requirement.actions.find((action) => action.busy && set.members.includes(action.atom))
    if (running !== undefined) ran.set(set.key, running.atom)
    else if (set.current !== null) ran.delete(set.key)
  }

  const waiting = hasWaitingFact(requirement.content)
  const settling = new Set(sets.flatMap((set) => {
    const side = sides.get(set.key)
    return side != null && (waiting || (set.current === null && ran.get(set.key) === side)) ? [side] : []
  }))

  // いまの側が、まだ分からない組があるあいだ（この「もの」の事実を、読み直している途中）は、組の外の操作（設定など）も、押せなくする
  const rereading = sets.some((set) => set.current === null && sides.get(set.key) != null)
  /** @param {FormRequirement} action @returns {FormRequirement} 待ちを出す口と、押せなくする口は、実行の途中として描かせる（フォームそのものは、そのまま: 成り行きは、実行した操作のフォームが持つ） */
  const settled = (action) =>
    (settling.has(action.atom) || (rereading && !flipping.has(action.atom))) && !action.run.busy ? { ...action, run: { ...action.run, busy: true } } : action

  // 入力のある操作を持つものは、操作を、中身の下に、縦に並べる
  const stacked = actions.some((action) => action.fields.length > 0)

  /** @param {FormRequirement} action @returns {string} 操作を置く箱のクラス */
  const slot = (action) =>
    [
      ...(flipping.has(action.atom) || onOpen.has(action.atom) ? [INLINE_WAIT] : []),
      ...(away.has(action.atom) || onOpen.has(action.atom) ? ['mk-away'] : []),
      ...more(action),
    ].join(' ')

  const drawn =
    actions.length === 0
      ? nothing
      : html`<div class="mk-row-actions" ${ref((holder) => {
          keepFocus(holder)
        })}>${repeat(
          actions,
          (action) => action.key,
          (action) => html`<div class=${slot(action)} data-mk-operation=${action.atom}>${draw(settled(action))}</div>`,
        )}</div>`

  return { drawn, stacked }
}
