/**
 * 配置を決める規則。作者が書いた関係（まとまりと、まとまりどうしの「ためにある」）と、
 * 宣言から読める関係と、いまの状態から、一つの呼び出し元に見える原子（present した状態と操作）の置き方を決める。規則があるのは、ここだけ。
 * 返すのは、ただのデータ。どのターゲットの表現にも寄らない語だけで書き、アダプターは読んで写すだけにする。
 * 宣言も、スキーマも、changes の変え方も、実行条件も知らない。受け取るのは、app.js がそれらを読んで作った、原子ごとの事実。
 *
 * 1つの関係からは、順も強調も決めない。複数の情報（所属・目的・前提・いま使えるか）が揃ったときだけ決め、
 * 揃わなければ、何も隠さず present の順に並べる。
 * まとまりどうしの前提（済むまで使えない）は、作者が書かない。原子の事実（操作が依る状態と、操作が変える状態）から、ここで読む。
 * 前提は、1段ではなく、つながりとして読む。待たれている区画は、先に済ませる側（前提の深さの浅い側）から並べ、
 * 強調するのは、そのうち、いま使える区画の主な操作だけにする。
 */

/**
 * @typedef {{ type: 'state', name: string, label: string, derivedFrom: readonly string[], holds?: readonly string[] }} StateAtom
 *   label は、present の name の、いまの値。derivedFrom は、値を derived で決めている元の状態の名前。derived でなければ空。
 *   holds は、この状態が含むもの（見分ける項目を持つ形に、名前を付けたもの）の名前。省くと、何も含まない
 * @typedef {{ type: 'operation', name: string, label: string, takesInput: boolean, subject?: string | null,
 *   readOnly: boolean, rereads: readonly string[], dependsOn: readonly string[], touches: readonly string[], ready: boolean }} OperationAtom
 *   subject は、ものの操作（入力が、ものを1つ指す操作）の、そのものの名前。省くか null なら、ものの操作ではない。
 *   readOnly は、changes が読み直しの項目だけ（空を含む）か。rereads は、読み直す先の状態の名前。
 *   dependsOn は、操作が依る状態の名前（実行条件が状態から決まるときの、その状態と、それを決めている元の状態。そうでなければ空）。
 *   touches は、操作が変える対象の名前（変えるものも、読み直すだけのものも）。
 *   ready は、この呼び出し元が、項目を指す入力を渡さずに確かめて、いま実行できるか
 * @typedef {StateAtom | OperationAtom} Atom 呼び出し元に見えている原子と、その宣言と状態から読める事実
 * @typedef {{ name: string | null, members: readonly string[] }} Group
 *   まとまり。name が null なら、名前を省いたまとまり。members は原子の名前（見えていないものを含む）
 * @typedef {{ from: number, to: number }} Pair 前者と後者の関係。数は Group の並びの中の位置
 * @typedef {{ supports: readonly Pair[] }} Related 作者が書いた関係。supports は、前者は後者のためにある
 */

/**
 * @typedef {{ name: string, at: typeof EACH | typeof WHOLE }} Attachment
 *   付いている原子と、付き方。each は一覧の各項目に、whole は状態そのものに付く
 * @typedef {{ name: string, attached: Attachment[] }} Placement
 *   区画に直接置く原子と、それに付く原子。どちらも present の順
 * @typedef {{ name: string | null, nameFrom: string | null, supporting: boolean, awaited: boolean, fulfilled: boolean,
 *   primary: string | null, emphasized: boolean, items: Placement[] }} Zone
 *   区画。name が null なら、名前の無い区画（どのまとまりにも入っていない原子を集めたものか、名前を省いて、借りる先も無いまとまり）。
 *   nameFrom は、名前を借りた原子の名前（name は、その原子の label）。借りていなければ null。
 *   supporting は、ほかの見えている区画のためにあるか。awaited は、いま使えない見えている区画から、待たれているか。
 *   fulfilled は、役目を果たし終えたか。primary は、主な操作の名前。emphasized は、主な操作を強調するか
 */

/** 一覧の各項目に付く */
const EACH = 'each'
/** 状態そのものに付く */
const WHOLE = 'whole'

/**
 * 区画の並びを決める。
 * @param {readonly Atom[]} atoms 呼び出し元に見えている原子。present の順
 * @param {readonly Group[]} groups 作者が書いた順
 * @param {Related} related
 * @returns {Zone[]} 待たれている区画、どちらでもない区画、ためにある区画の順。待たれている区画どうしは、前提の深さの浅い順。
 *   それ以外と、同じ深さどうしは、区画の最初の原子の present の順
 */
export function arrange(atoms, groups, related) {
  const grouped = new Set(groups.flatMap((group) => group.members))
  /**
   * 区画: まとまり1つが区画1つ。中身が1つも見えないまとまりは区画にしない。どこにも入っていない原子は、名前の無い区画に集める
   * @param {readonly Atom[]} placeable 区画に分ける原子
   */
  const draftsOf = (placeable) => [
    ...groups.map((group, index) => ({ index, name: group.name, atoms: placeable.filter((atom) => group.members.includes(atom.name)) })),
    { index: null, name: null, atoms: placeable.filter((atom) => !grouped.has(atom.name)) },
  ].filter((draft) => draft.atoms.length > 0)
  // じかに置かれる状態（自分の区画の中で、どこにも付かない状態）。状態が付く先は状態だけなので、状態だけを区画に分けて読む
  const standing = new Set(draftsOf(atoms.filter((atom) => atom.type === 'state')).flatMap((draft) => {
    const inZone = new Map(draft.atoms.map((atom) => [atom.name, atom]))
    return draft.atoms.filter((atom) => targetOf(inZone, atom) === null).map((atom) => atom.name)
  }))
  // ものの操作は、そのものを含む、じかに置かれる状態すべてに付く（まとまりには書かない。書いてあっても、区画には、じかに置かない）。
  // そのものを含む状態が、1つも、じかに置かれなければ（見えていないか、別の状態に付いている）、ほかの操作と同じに扱い、区画に、じかに置く
  const things = atoms.filter((atom) => atom.type === 'operation' && atom.subject !== undefined && atom.subject !== null
    && atoms.some((other) => other.type === 'state' && standing.has(other.name) && (other.holds ?? []).includes(/** @type {string} */ (atom.subject))))
  const drafts = draftsOf(atoms.filter((atom) => !things.includes(atom)))

  // 相手の区画が見えていない関係は、無いものとして扱う
  const visible = new Set(drafts.map((draft) => draft.index))
  /** @param {readonly Pair[]} pairs */
  const between = (pairs) => pairs.filter((pair) => visible.has(pair.from) && visible.has(pair.to))
  const supports = between(related.supports)
  const requires = prerequisitesAmong(drafts)
  const usable = new Set(drafts.filter((draft) => isUsable(draft.atoms)).map((draft) => draft.index))

  /** @type {Set<number | null>} 待たれている: ある区画がこの区画を前提にしていて、その区画がいま使えない */
  const awaited = new Set(requires.filter((pair) => !usable.has(pair.from)).map((pair) => pair.to))
  /** @type {Set<number | null>} ためにある: ある区画のためにある */
  const supporting = new Set(supports.map((pair) => pair.from))
  /**
   * 役目を果たし終えた: 相手のためにあり、相手はこの区画を前提にしていて、相手はいま使える。かつ、待たれていない。
   * NOTE: 「相手はいま使える」は「待たれていない」に含まれる（前提にしている相手が使えなければ、この区画は待たれている）。定義の3つを、そのまま書いている
   * @type {Set<number | null>}
   */
  const fulfilled = new Set(supports
    .filter((pair) => usable.has(pair.to) && requires.some((other) => other.from === pair.to && other.to === pair.from))
    .map((pair) => pair.from)
    .filter((index) => !awaited.has(index)))

  /** @type {Set<number | null>} 前提にされている: ある区画が、この区画を前提にしている（相手がいま使えるかは問わない） */
  const required = new Set(requires.map((pair) => pair.to))
  /**
   * 輪に入っている前提か: 前提にした相手から、前提をたどって、元の区画へ戻れる。たどった区画は覚えて、二度はたどらない。
   * @param {Pair} pair
   * @returns {boolean}
   */
  const isCircular = (pair) => {
    const seen = new Set([pair.to])
    for (const index of seen) {
      for (const next of requires.filter((other) => other.from === index)) seen.add(next.to)
    }
    return seen.has(pair.from)
  }
  // 宣言から読む前提は、輪になりうる。輪に入っている前提は、順には使わない（待たれているか・強調は、輪でも同じ規則で決める）
  const ordering = requires.filter((pair) => !isCircular(pair))
  /**
   * 前提の深さ: 前提を持たない区画は 0。持つ区画は、前提のうち最も深いものの次。見えている区画どうしの前提だけをたどる。
   * NOTE: 輪に入っている前提を除いた残りは、輪にならないので、たどり終わる
   * @param {number | null} index
   * @returns {number}
   */
  const depthOf = (index) => Math.max(0, ...ordering.filter((pair) => pair.from === index).map((pair) => depthOf(pair.to) + 1))

  /** @param {typeof drafts[number]} draft 規則1（順）: 待たれている区画が先、ためにある区画（待たれているものを除く）が最後 */
  const rank = (draft) => (awaited.has(draft.index) ? 0 : supporting.has(draft.index) ? 2 : 1)
  /** @param {typeof drafts[number]} draft 規則1（順）: 待たれている区画どうしは、前提の深さの浅い順（先に済ませる側が先）。それ以外は、深さで比べない */
  const depthAmongAwaited = (draft) => (awaited.has(draft.index) ? depthOf(draft.index) : 0)
  /** @param {typeof drafts[number]} draft */
  const first = (draft) => atoms.indexOf(draft.atoms[0])
  /**
   * 規則3（強調）: 待たれている区画があれば、待たれていて、いま使える区画の主な操作だけ（使えない区画は、自分の前提が済むまで進めない）。
   * 無ければ、ためにある区画でも、前提にされている区画でもない区画の主な操作だけ（前提にしている区画がどれも使えるので、前提にされている区画は済んだ側）
   * @param {number | null} index
   */
  const emphasizes = (index) => (awaited.size > 0
    ? awaited.has(index) && usable.has(index)
    : !supporting.has(index) && !required.has(index))

  return drafts
    .toSorted((left, right) => rank(left) - rank(right) || depthAmongAwaited(left) - depthAmongAwaited(right) || first(left) - first(right))
    .map((draft) => {
      const { primary, items } = placed(draft.atoms, things)
      // 名前を省いたまとまりは、どこにも付いていない中身が1つだけなら、その原子の名前を借りる
      const lender = draft.index !== null && draft.name === null && items.length === 1
        ? draft.atoms.find((atom) => atom.name === items[0].name) ?? null
        : null
      return {
        name: draft.name ?? lender?.label ?? null,
        nameFrom: lender?.name ?? null,
        supporting: supporting.has(draft.index),
        awaited: awaited.has(draft.index),
        // 規則2（畳む候補）は、役目を果たし終えた区画だけ。どう写すかは、アダプターが決める
        fulfilled: fulfilled.has(draft.index),
        primary,
        emphasized: primary !== null && emphasizes(draft.index),
        items,
      }
    })
}

/**
 * まとまりどうしの前提を、原子の事実から読む。
 * まとまり G1 は、まとまり G2（G1 とは別）を前提にする = G1 の見えている操作が依る状態を、G2 の見えている操作が変える。
 * 同じまとまりの中の操作どうしは数えない。どのまとまりにも入っていない原子の区画は、前提を持たず、前提にもされない。
 * @param {readonly { index: number | null, atoms: readonly Atom[] }[]} drafts 見えている区画と、その呼び出し元に見えている原子
 * @returns {Pair[]} from は、to が済むまで使えない。同じ組は一度だけ。輪になりうる
 */
function prerequisitesAmong(drafts) {
  /** @param {{ atoms: readonly Atom[] }} draft */
  const operationsOf = (draft) => draft.atoms.filter((atom) => atom.type === 'operation')
  return drafts.flatMap((dependent) => drafts.flatMap((provider) => {
    const { index: from } = dependent
    const { index: to } = provider
    if (from === null || to === null || from === to) return []
    const depended = new Set(operationsOf(dependent).flatMap((atom) => atom.dependsOn))
    return operationsOf(provider).some((atom) => atom.touches.some((name) => depended.has(name))) ? [{ from, to }] : []
  }))
}

/**
 * まとまりが、いま使えるか。
 * @param {readonly Atom[]} atoms 区画の原子
 * @returns {boolean} 区画の操作（ものの所に付いた操作は、区画の原子に入らない）のうち、1つでもいま実行できれば真。操作が1つも無ければ、使えるものとして扱う
 */
function isUsable(atoms) {
  const free = atoms.filter((atom) => atom.type === 'operation')
  return free.length === 0 || free.some((atom) => atom.type === 'operation' && atom.ready)
}

/**
 * 区画の中の置き方を決める。
 * @param {readonly Atom[]} atoms 区画の原子。present の順
 * @param {readonly Atom[]} things ものの操作（どの区画の状態にも、そのものを含んでいれば付く）。present の順
 * @returns {Pick<Zone, 'primary' | 'items'>}
 */
function placed(atoms, things) {
  const inZone = new Map(atoms.map((atom) => [atom.name, atom]))
  // 区画の中の順: present の順。付いたものは、付く先の所に出る
  const items = atoms.filter((atom) => targetOf(inZone, atom) === null).map((atom) => ({
    name: atom.name,
    attached: [
      ...atoms.flatMap((other) => {
        const target = targetOf(inZone, other)
        return target?.name === atom.name ? [{ name: other.name, at: target.at }] : []
      }),
      // ものの操作は、そのものを含む状態の、そのものの所に付く（入れ子の中のものも含む）
      ...things.flatMap((/** @returns {Attachment[]} */ (thing) => (atom.type === 'state' && thing.type === 'operation' && (atom.holds ?? []).includes(/** @type {string} */ (thing.subject))
        ? [{ name: thing.name, at: EACH }]
        : []))),
    ],
  }))
  // 主な操作: どこにも付かない操作が1つだけなら、それが主な操作
  const free = atoms.filter((atom) => atom.type === 'operation' && targetOf(inZone, atom) === null)
  return { primary: free.length === 1 ? free[0].name : null, items }
}

/**
 * 付き方: 付く先。付くのは、付く先が同じ区画に見えていて、その付く先がどこにも付いていないときだけ（付いたものには付けない）。
 * @param {ReadonlyMap<string, Atom>} inZone 区画の原子。名前から
 * @param {Atom} atom
 * @returns {Attachment | null} name は付く先の名前
 */
function targetOf(inZone, atom) {
  const candidate = candidateOf(atom)
  const target = candidate === null ? undefined : inZone.get(candidate.name)
  return candidate === null || target === undefined || targetOf(inZone, target) !== null ? null : candidate
}

/**
 * 宣言から読める、付く先の候補。区画も、見えているかも見ない。
 * @param {Atom} atom
 * @returns {Attachment | null} name は付く先の状態の名前
 */
function candidateOf(atom) {
  // 1つの状態から derived で決まる状態は、元の状態に付く
  if (atom.type === 'state') return new Set(atom.derivedFrom).size === 1 ? { name: atom.derivedFrom[0], at: WHOLE } : null
  // 入力が無く、読み直すだけで、読み直す先が1つの操作は、その状態に付く
  if (!atom.takesInput && atom.readOnly && atom.rereads.length === 1) return { name: atom.rereads[0], at: WHOLE }
  return null
}
