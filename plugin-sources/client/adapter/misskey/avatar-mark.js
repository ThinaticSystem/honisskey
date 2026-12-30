/**
 * アバターの印: 設定で指された状態の中の「もの」のうち、指された真偽の項目が真のものと、同じ id の利用者のアバター（ホストが描くもの）に、その項目に付いた語彙の印を描かせる。
 */
import { instancesOf, shapeOf, unwrap } from 'msie'
import { stateOf } from './views.js'

/**
 * @typedef {import('msie/core/shape.js').Shape} Shape
 * @typedef {import('./registration.js').Registration} Registration
 * @typedef {import('./parts.contract.js').Marked} Marked
 * @typedef {Readonly<Record<string, string>>} AvatarMarkSettings 状態の名前から、その値の中の「もの」の、真偽の項目（語彙の印を持つもの）の名前へ
 * @typedef {() => readonly (readonly [id: string, marked: Marked])[]} MarkSource いま、印の要る利用者の id と、その印（定義 1 つの分）
 * @typedef {(source: MarkSource) => () => void} AddMarks 出どころを足す関数。返るのは、その出どころの答えが変わったかもしれないときに呼ぶ関数
 */

/**
 * 置き場所 avatar へ出す印を束ねる。1 つのアバターに載る印を、描くポートがまとめて受け取れるように、定義がいくつ在っても、ホストへの登録は 1 つにする。
 * @param {import('../misskey.contract.js').MisskeyHost} host
 * @param {import('./registration.js').Assembly['avatarMark']} draw 印を描くポート
 * @returns {AddMarks | null} 印を描くポートが無ければ null
 */
export function avatarMarksOn(host, draw) {
  if (draw === undefined) return null

  /** @type {MarkSource[]} */
  const sources = []
  /** @type {Set<() => void>} 印の要る利用者か、その印が、変わったときに呼ぶ相手（ホストと、置いてある要素） */
  const listeners = new Set()

  /** @type {Map<string, Marked[]>} 利用者の id から、その印へ */
  let marked = new Map()
  let told = '[]'

  const refresh = () => {
    /** @type {Map<string, Marked[]>} */
    const next = new Map()
    for (const source of sources) for (const [id, mark] of source()) next.set(id, [...(next.get(id) ?? []), mark])
    const telling = JSON.stringify([...next])
    if (telling === told) return

    told = telling
    marked = next
    for (const listener of [...listeners]) listener()
  }

  return (source) => {
    if (sources.length === 0) {
      host.place('avatar', {
        wants: ({ id }) => marked.has(id),
        mount: (container, { id }) => {
          /** @type {string | null} いま描いてある印 */
          let drawn = null
          let undo = () => {}

          // 指された利用者の印が、替わったら（別の定義の印が、足された・消えた）、描き直す。同じなら、触らない
          const redraw = () => {
            const marks = marked.get(id) ?? []
            const drawing = JSON.stringify(marks)
            if (drawing === drawn) return

            drawn = drawing
            undo()
            undo = marks.length === 0 ? () => {} : draw(container, marks)
          }

          redraw()
          listeners.add(redraw)
          return () => {
            listeners.delete(redraw)
            undo()
          }
        },
        subscribe: (changed) => {
          listeners.add(changed)
          return () => { listeners.delete(changed) }
        },
      })
    }

    sources.push(source)
    return refresh
  }
}

/**
 * 形の中の「もの」のうち、その名前の、語彙の印を持つ真偽の項目を持つものを並べる。
 * @param {Shape} shape 状態の値の形
 * @param {string} field 真偽の項目の名前
 * @returns {{ entity: string, key: string, marked: Marked }[]} ものの名前と、見分ける項目の名前と、語彙の印。同じ名前のものは、1 度だけ
 */
function markedIn(shape, field) {
  /** @type {{ entity: string, key: string, marked: Marked }[]} */
  const found = []

  /** @param {Shape} inner */
  const walk = (inner) => {
    switch (inner.kind) {
      case 'optional': return walk(inner.inner)
      case 'list': return walk(inner.item)
      case 'record': return walk(inner.value)
      case 'variant': return inner.cases.forEach((one) => { walk(one.shape) })
      case 'object': {
        const flag = inner.fields.find((candidate) => candidate.key === field)
        const key = inner.fields.find((candidate) => candidate.itemKey)
        const { extensions } = flag?.shape ?? {}

        if (
          inner.entity !== undefined &&
          key !== undefined &&
          flag !== undefined &&
          unwrap(flag.shape).kind === 'boolean' &&
          extensions !== undefined &&
          !found.some((known) => known.entity === inner.entity)
        ) {
          found.push({ entity: inner.entity, key: key.key, marked: { extensions } })
        }

        return inner.fields.forEach((candidate) => { walk(candidate.shape) })
      }
      default: return undefined
    }
  }

  walk(shape)
  return found
}

/**
 * 利用者がいなければ、何もしない（状態を読めない）。
 * @param {Registration} registration
 * @param {AvatarMarkSettings} settings
 * @param {AddMarks | null} add avatarMarksOn の答え。null なら、設定を確かめるだけ
 */
export function registerAvatarMarks(registration, settings, add) {
  const { definition, who, watch } = registration
  const sources = Object.entries(settings).map(([name, field]) => {
    const shape = shapeOf(stateOf(registration, 'avatarMark', name).schema)
    const things = markedIn(shape, field)
    if (things.length === 0) throw new Error(`設定 avatarMark の、状態 ${name} の「もの」に、${field} という、レンダラーの語彙の印を持つ真偽の項目がありません（定義 ${definition.name}）`)
    return { name, field, shape, things }
  })
  if (who.identity === null || add === null || sources.length === 0) return

  /** @type {() => void} 出どころを足してから、入る */
  let refresh = () => {}
  const session = watch(sources.map((source) => source.name), () => { refresh() })

  refresh = add(() => {
    // 印は「だれがそうか」を見せる。その一覧の状態を、呼び出し元に読むことが許されていないあいだは、同じ印を、ほかの出どころ（自分の 1 件など）からも出さない
    // 断られて読めなかった時（error）と、読んだ後に許されなくなった時（refusal。前の値は残っている）の両方。許されれば、また出る
    const barred = (/** @type {string} */ name) => {
      const { error, refusal } = session.loaded(name)
      return error?.code === 'not_permitted' || refusal?.code === 'not_permitted'
    }

    const withheld = new Set(sources.flatMap(({ name, shape, things }) => (
      unwrap(shape).kind === 'list' && barred(name) ? things.map((thing) => JSON.stringify(thing.marked)) : []
    )))
    return sources.flatMap(({ name, field, shape, things }) => {
      const { value } = session.loaded(name)
      return things.filter((found) => !withheld.has(JSON.stringify(found.marked))).flatMap(({ entity, key, marked }) => (
        instancesOf(shape, value, entity).flatMap(/** @returns {(readonly [string, Marked])[]} */ (thing) => {
          const id = thing[key]
          return thing[field] === true && typeof id === 'string' ? [[id, marked]] : []
        })
      ))
    })
  })

  refresh()
}
