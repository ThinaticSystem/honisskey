/**
 * cli アダプター。定義を列挙して、コマンドの引数と標準入出力による表現を作る。
 * 操作・状態・入力項目の名前は、コマンドと引数の慣習に合わせてハイフン区切りにして使う（requestCancellation → request-cancellation）。
 * 構造は describe() の JSON Schema を shapeOf で読んだ形からだけ知る（入力の項目は、入力全体の object を読んだ fields）。スキーマライブラリも題材も知らない。
 * 標準入出力・ファイル・終了コードはポートとして受け取り、実行環境には直接触れない。
 * 定義が配置を持つとき（session.arrange() が区画の並びを返すとき）は、ヘルプの章と順だけを、その並びのとおりにする。
 * 章の名前は、区画の名前（名前を借りた区画なら、借りた名前）。ヘルプを出すたびに、その時点の配置を読むので、章の順は状態で変わりうる。
 * 役目を果たし終えた区画も、強調も、ヘルプには写さない。コマンドの名前・引数・実行時の出力は、配置で変わらない。
 * 先に済ませる操作は、コアが返したもの（describe の操作の表現と、断るときのエラー）を読んで、コマンドの名前にして添える。
 * ヘルプでは、その操作の説明の行に、断るときは、失敗の文言に添える。先に済ませる操作の無い操作の出力は、変わらない。
 * 結果が一覧の項目である操作は、コアが返したもの（describe の操作の表現の項目と、結果を渡せる操作を読む関数）を読んで、
 * ヘルプのその操作の説明の行に、どの一覧の項目かと、渡せるコマンドと引数を添える。実行の結果の出力は、変えない。
 * ものを指す引数に条件があれば、コアが返したもの（describe の操作の表現の refs）を読んで、ヘルプのその引数の説明に、人が読める文で添える。
 * 外から読む状態（describe の状態の表現が external を持つもの）は、引数を、操作と同じ決まりでオプションにし、続きのある一覧には --before・--after を足す。
 * 読むのは、セッションの読む口（load）。出力の終わりに、向きごとの、続きがあるかと、次に渡す値を出す。対話モードでは、読んだ状態に変化が届いたら、1行で知らせる。
 * 試し書き（語の一式・段 4a の 減 2）: 読んだ状態が、古くなった（操作が変えた、外から知らされた）ときも、同じ1行で知らせる。読み直しは、しない（利用者が、もう1度、読む）。
 * 断りは、種類（コアの code）から、表示と終了コードを決める。作者の断りが添えた出どころと、待つ秒数は、失敗の文言の次の行に出す。
 * ものの呼び名（コアが文字にしたもの）があれば、そのものの項目の前の行に出す。空のときの文（describe の状態の表現の empty）があれば、0 件の一覧の代わりに出す。
 * 試し書き（語の一式・段 2）: 済むと成り立つこと・排他な操作の組・確かめ・重みは、ヘルプのその操作の説明の行に添える（どれも書いていない操作のヘルプは、変わらない）。
 * 確かめ（describe の操作の表現の confirm）を宣言した操作のコマンドは、確かめ済みの印を、値を取らない引数（--yes）で受ける。
 * 付けずに呼ばれたら、1回の実行では、問いの文を添えて断りを伝える（終了コード 4）。対話モードでは、問いの文を出して、標準入力の次の1行を、答えとして読む。
 */
import { CONFIRMATION_REQUIRED, FIRST, ITEM_OF, holdersOf, parseText, resultOf, shapeOf, takersOf, unwrap } from '../core/index.js'
import { conditionNote, ensuresNotes, exclusiveWith } from './condition.js'

/**
 * @typedef {import('../core/app.js').Definition} Definition
 * @typedef {import('../core/app.js').Session} Session
 * @typedef {import('../core/app.js').View} View
 * @typedef {import('../core/app.js').OperationView} OperationView
 * @typedef {import('../core/app.js').StateView} StateView
 * @typedef {import('../core/app.js').Snapshot} Snapshot
 * @typedef {import('../core/app.js').ElementError} ElementError
 * @typedef {import('../core/standard.js').Issue} Issue
 * @typedef {import('../core/shape.js').Shape} Shape
 * @typedef {import('../core/shape.js').ObjectShape} ObjectShape
 * @typedef {import('../core/shape.js').Field} Field
 * @typedef {import('../core/arrangement.js').Zone} Zone
 */

/**
 * @typedef {object} CliPorts
 * @property {readonly string[]} argv アプリより後ろの引数。空ならヘルプ、先頭が --interactive なら対話モード
 * @property {{ readLine: (options?: { hidden?: boolean }) => Promise<string | null>, readAll: () => Promise<string> }} stdin
 *   readLine は次の1行（改行を除く）。尽きたら null。hidden は、端末なら入力を表示しない指定
 * @property {{ write: (text: string) => unknown }} stdout
 * @property {{ write: (text: string) => unknown }} stderr
 * @property {(path: string) => Promise<string>} readFile 読めなければ拒否する
 * @property {(path: string, text: string) => Promise<void>} writeFile 書けなければ拒否する。上書きの可否はこのポートが決める
 * @property {boolean} [isTerminal] 真なら、入力を促す文言を標準エラーへ出す
 * @property {() => string | null} [identify] 身元を返す。省くと身元なし
 * @property {(code: number) => void} setExitCode 失敗があったときに 1 を渡す
 */

/**
 * @typedef {Pick<CliPorts, 'stdin' | 'stdout' | 'stderr' | 'readFile' | 'writeFile'> & { isTerminal: boolean, exitCodes: Set<number>, loads: Map<string, Tracked> }} Io
 *   exitCodes は、ここまでに伝えた失敗の、終了コード。loads は、この実行で読んだ、外から読む状態（状態の名前と引数の JSON から）
 * @typedef {{ name: string, input: Record<string, unknown>, revision: number, arrived: number, stale: boolean, busy: boolean }} Tracked
 *   読んだ、外から読む状態1つ分。revision・arrived・stale は、読み終えたとき（か、直近に知らせたとき）の、覚えの写しの値。busy は、この実行が、いま読んでいる途中か
 * @typedef {{ name: string, mount: (definition: Definition) => Promise<void> }} CliAdapter
 */

const INTERACTIVE = '--interactive'
const NONE = '（なし）'
/** 失敗の終了コード。種類ごとに決めていないものは、これ */
const FAILED_EXIT_CODE = 1
/**
 * 断りの種類ごとの、終了コード。待てば通る断りは、一時的な失敗（sysexits の EX_TEMPFAIL と同じ 75）。もう済んでいる断りは、ほかの失敗と分けた 3
 * @type {Readonly<Record<string, number>>}
 */
const EXIT_CODES = Object.freeze({ rate_limited: 75, already_done: 3, [CONFIRMATION_REQUIRED]: 4 })
/** 失敗の文言の頭。もう済んでいる断りは、失敗と分けて言う */
const ALREADY_DONE = 'already_done'
// NOTE: --yes は仮の名前。変えるときは、この定数の値だけを変える
/** 確かめ済みの印を渡す引数（値を取らない）。確かめ（confirm）を宣言した操作のコマンドだけが受ける */
const YES = 'yes'
/** 対話モードの問いに、実行すると答える文字（小文字にして比べる） */
const AGREED = ['y', YES]
/** 重みの言い方 */
const WEIGHT_NOTES = Object.freeze({ primary: '主な操作', danger: '危険な操作' })
// 改行とタブを除く制御文字。第三者由来の文字列が端末を操作しないよう、表示のときに置き換える
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

/**
 * @param {CliPorts} ports
 * @returns {CliAdapter} mount は、コマンド（対話モードなら入力が尽きるまで）が終わると解決する
 */
export function cli({ argv, stdin, stdout, stderr, readFile, writeFile, isTerminal = false, identify = () => null, setExitCode }) {
  /** @type {Io} */
  const io = { stdin, stdout, stderr, readFile, writeFile, isTerminal, exitCodes: new Set(), loads: new Map() }
  return {
    name: 'cli',
    mount: async (definition) => {
      const session = definition.connect({ kind: 'person', client: null, identity: identify() })
      assertFlagsAreDistinct(session.describe())
      if (argv.length === 0) {
        stdout.write(help(definition.name, session.describe(), session.arrange()))
        return
      }
      const succeeded = argv[0] === INTERACTIVE ? await interact(definition.name, session, argv.slice(1), io) : await runOnce(session, argv, io)
      // 伝えた失敗が、1つの種類だけなら、その種類の終了コード。種類が混ざったときと、使い方の誤りは、ふつうの失敗のコード
      if (!succeeded) setExitCode(io.exitCodes.size === 1 ? [...io.exitCodes][0] : FAILED_EXIT_CODE)
    },
  }
}

/**
 * @param {Session} session
 * @param {readonly string[]} tokens
 * @param {Io} io
 * @returns {Promise<boolean>} 成功したか
 */
async function runOnce(session, tokens, io) {
  const perform = await prepare(session, tokens, io, false)
  return perform !== null && perform()
}

/**
 * 対話モード。標準入力の1行を1コマンドとして、同じセッションで順に実行する。
 * 行末に & を付けたコマンドは終わるのを待たずに次の行へ進み、入力が尽きたあとで、それらが終わるのを待つ。
 * help の1行は、その時点のヘルプを出す（状態によって表示名が変わるアプリのため）。
 * @param {string} appName
 * @param {Session} session
 * @param {readonly string[]} extra --interactive より後ろの引数
 * @param {Io} io
 * @returns {Promise<boolean>} すべて成功したか
 */
async function interact(appName, session, extra, io) {
  if (extra.length > 0) return refuse(io, `${INTERACTIVE} は、ほかの引数と一緒には使えません`) !== null
  let succeeded = true
  /** @type {Promise<boolean>[]} */
  const background = []
  // 通知を受けているあいだ、このセッションは、読んだ状態を「見ている」。読んだ状態に変化が届いたら（外から、値か項目が届いた。古くなった）、1行で知らせる
  const unsubscribe = session.subscribe(() => {
    for (const tracked of io.loads.values()) {
      const now = session.loaded(tracked.name, tracked.input)
      if (tracked.busy || now.phase === 'loading') continue
      const added = now.arrived - tracked.arrived
      // 古くなったことは、1度だけ知らせる（自分の操作で古くなった覚えに、同じことの、外からの知らせが重なっても、1行）。読み直しは、しない
      const outdated = now.stale && !tracked.stale
      // 新しい値が届いた（古くなっていない覚えが、変わった）ことと、新しい項目が届いたことは、届くたびに知らせる
      const arrived = now.revision !== tracked.revision && (!now.stale || added > 0)
      if (outdated || arrived) io.stdout.write(`知らせ: ${kebab(tracked.name)} が変わりました${added > 0 ? `（新しい項目 ${added} 件）` : ''}\n`)
      Object.assign(tracked, { revision: now.revision, arrived: now.arrived, stale: now.stale })
    }
  })
  for (;;) {
    if (io.isTerminal) io.stderr.write('> ')
    const line = await io.stdin.readLine()
    if (line === null) break
    const inBackground = /(^|\s)&\s*$/.test(line)
    const tokens = tokenize(inBackground ? line.replace(/&\s*$/, '') : line)
    if (!tokens.ok) {
      refuse(io, tokens.message)
      succeeded = false
    } else if (tokens.value.length === 1 && tokens.value[0] === 'help' && !session.describe().some((view) => view.name === 'help')) {
      io.stdout.write(help(appName, session.describe(), session.arrange()))
    } else if (tokens.value.length > 0) {
      // 終わるのを待たずに進めるコマンドは、問いの答えを、次の行から読めない（次の行は、次のコマンド）ので、問わない
      const perform = await prepare(session, tokens.value, io, !inBackground)
      if (perform === null) succeeded = false
      else if (inBackground) background.push(perform())
      else if (!await perform()) succeeded = false
    }
  }
  const finished = (await Promise.all(background)).every(Boolean)
  // 見るのをやめる（外から届く変化を受ける口が、止まる）
  unsubscribe()
  return finished && succeeded
}

/**
 * コマンドを解釈し、入力を揃える。操作の実行は、返した関数を呼んだ時点で始まる。
 * @param {Session} session
 * @param {readonly string[]} tokens 先頭が操作名か状態名
 * @param {Io} io
 * @param {boolean} asks 確かめ（confirm）が要る操作を、確かめ済みの印（--yes）なしで呼ばれたとき、標準入力の次の1行で、問うか（対話モード）。偽なら、断りを伝える
 * @returns {Promise<(() => Promise<boolean>) | null>} 実行する関数（成功したかを返す）。解釈できなければ、標準エラーへ伝えて null
 */
async function prepare(session, [name, ...rest], io, asks) {
  /** @returns {View | undefined} いまの時点の表示（状態によって表示名が変わるので、使うたびに取り直す） */
  const currentView = () => session.describe().find((candidate) => kebab(candidate.name) === name)
  const view = currentView()
  // NOTE: 対話モードで行がずれると秘密の行がここへ来うるので、分からなかった名前は出力に写さない
  if (view === undefined) return refuse(io, 'その名前の操作も状態もありません')
  /** @param {unknown} value 状態の値 @returns {string} 状態の値の出力。0 件の一覧は、空のときの文があれば、それ */
  const stateText = (value) => {
    const current = currentView()
    const now = current?.type === 'state' ? current : /** @type {StateView} */ (view)
    return Array.isArray(value) && value.length === 0 && now.empty !== undefined ? sanitize(now.empty) : render(shapeOf(now.schema), value, session.nameOf)
  }
  const external = view.type === 'state' ? view.external : undefined
  if (view.type === 'state' && external === undefined) {
    if (rest.length > 0) return refuse(io, `${name} は状態なので、引数を取りません`)
    return async () => {
      const result = session.read(view.name)
      if (!result.ok) return reportError(io, result.error)
      io.stdout.write(`${stateText(result.value)}\n`)
      return true
    }
  }

  // 確かめ済みの印（値を取らない引数）は、確かめを宣言した操作だけが受ける
  const flags = parseFlags(rest, view.type === 'operation' && view.confirm !== undefined ? [YES] : [])
  if (!flags.ok) return refuse(io, flags.message)
  const confirmed = flags.switches.has(YES)
  /** @type {Record<string, unknown>} */
  const input = {}
  /** @type {Issue[]} */
  const issues = []
  /** @type {string[]} */
  const misuses = []
  /** @type {Field[]} */
  const secrets = []
  const known = new Set()
  /** @param {Field} field @param {string} text */
  const accept = (field, text) => {
    const parsed = parseText(field.shape, text)
    if (parsed.ok) input[field.key] = parsed.value
    else issues.push(...parsed.issues.map((issue) => ({ path: [field.key, ...issue.path], message: issue.message })))
  }

  const fields = fieldsOf(view.type === 'state' ? external?.input ?? null : view.input)
  /** @type {[Field, string][]} 項目とパス */
  const fileInputs = []
  for (const field of fields) {
    const base = unwrap(field.shape)
    const flag = kebab(field.key)
    const fileFlag = fileFlagOf(field.key)
    const text = flags.value.get(flag)
    const path = acceptsFile(base) ? flags.value.get(fileFlag) : undefined
    known.add(flag).add(acceptsFile(base) ? fileFlag : flag)
    if (isSecret(base)) {
      if (text !== undefined) misuses.push(`--${flag} は引数では渡せません。標準入力の次の1行から読みます`)
      secrets.push(field)
    } else if (text !== undefined && path !== undefined) {
      misuses.push(`--${flag} と --${fileFlag} は、どちらか一方だけを渡します`)
    } else if (path !== undefined) {
      fileInputs.push([field, path])
    } else if (text !== undefined) {
      accept(field, text)
    }
  }
  // 入力に out という項目がある操作では、その項目を優先し、結果のファイルへの書き出しは使えない
  const outPath = view.type === 'state' || fields.some((field) => field.key === 'out') ? undefined : flags.value.get('out')
  if (view.type === 'operation') known.add('out')
  /** @type {Record<string, string>} 続きを読むときのページ（外から読む状態の、--before・--after） */
  const page = {}
  for (const toward of external?.pages ?? []) {
    known.add(toward)
    const edge = flags.value.get(toward)
    if (edge !== undefined) page[toward] = edge
  }
  for (const flag of flags.value.keys()) {
    if (!known.has(flag)) misuses.push(`--${flag} という引数はありません`)
  }
  if (view.type === 'operation' && outPath !== undefined && !(view.yields !== null && acceptsFile(unwrap(shapeOf(view.yields))))) misuses.push('この操作の結果は、--out では受け取れません')
  if (misuses.length > 0) return refuse(io, misuses.join('\n'))

  for (const [field, path] of fileInputs) {
    try {
      accept(field, path === '-' ? await io.stdin.readAll() : await io.readFile(path))
    } catch (error) {
      return refuse(io, `${path} を読めませんでした: ${messageOf(error)}`)
    }
  }
  if (issues.length > 0) {
    reportError(io, { code: 'invalid_input', message: '入力が正しくありません', issues })
    return null
  }
  // ほかの入力が読めると分かってから秘密を読む。誤った引数のために鍵を入力させない
  for (const field of secrets) {
    const label = field.shape.label ?? field.key
    if (io.isTerminal) io.stderr.write(`${label}: `)
    const line = await io.stdin.readLine({ hidden: true })
    if (line === null) return refuse(io, `${label} を標準入力から読めませんでした`)
    // 省ける秘密は、空の行なら渡さない
    if (line !== '' || field.required) input[field.key] = line
  }

  if (view.type === 'state') {
    return async () => {
      const key = `${view.name} ${JSON.stringify(input)}`
      /** @type {Tracked} */
      const tracked = io.loads.get(key) ?? { name: view.name, input, revision: 0, arrived: 0, stale: false, busy: false }
      io.loads.set(key, tracked)
      tracked.busy = true
      const result = await session.load(view.name, input, page)
      const now = session.loaded(view.name, input)
      Object.assign(tracked, { revision: now.revision, arrived: now.arrived, stale: now.stale, busy: false })
      if (!result.ok) return reportError(io, result.error)
      // 続きのある一覧は、出力の終わりに、向きごとの、続きがあるかと、次に渡す値を出す
      const paging = (external?.pages ?? []).map((toward) => {
        const next = result.next?.[toward] ?? null
        return `続き（--${toward}）: ${result.more?.[toward] === true && next !== null ? `あり（次は --${toward} ${sanitize(next)}）` : 'なし'}`
      })
      io.stdout.write(`${[stateText(result.value), ...paging].join('\n')}\n`)
      return true
    }
  }
  return async () => {
    let succeeded = true
    let shown = 0
    let elements = session.invoke(view.name, input, { confirmed })
    if (asks && !confirmed) {
      // 対話モード: 確かめが要るなら、問いの文を出して、次の1行を答えとして読む。実行すると答えたら、確かめ済みの印を付けて、呼び直す
      const first = await firstOf(elements)
      if (first !== null && 'error' in first && first.error.code === CONFIRMATION_REQUIRED) {
        io.stdout.write(`確かめ: ${sanitize(first.error.question ?? first.error.message)}（${AGREED[0]} で実行。ほかは、やめる）\n`)
        if (io.isTerminal) io.stderr.write('? ')
        const answer = await io.stdin.readLine()
        if (answer === null || !AGREED.includes(answer.trim().toLowerCase())) {
          io.stdout.write('やめました\n')
          return true
        }
        elements = session.invoke(view.name, input, { confirmed: true })
      }
    }
    for await (const element of elements) {
      if ('error' in element) {
        succeeded = reportError(io, element.error)
      } else if (outPath !== undefined) {
        // ファイルへ書くのは最後の要素だけ
        if (element.last) succeeded = await writeResult(io, outPath, element.value)
      } else if (view.yields !== null || element.last) {
        const current = currentView()
        const yields = current?.type === 'operation' && current.yields !== null ? current.yields : view.yields
        const text = yields === null ? '完了しました' : render(shapeOf(yields), element.value, session.nameOf)
        io.stdout.write(`${shown > 0 ? '\n' : ''}${text}\n`)
        shown += 1
      }
    }
    return succeeded
  }
}

/**
 * @param {Io} io
 * @param {string} path
 * @param {unknown} value
 * @returns {Promise<boolean>} 書けたか
 */
async function writeResult(io, path, value) {
  try {
    await io.writeFile(path, String(value ?? ''))
  } catch (error) {
    io.stderr.write(`操作は完了しましたが、${path} へ書き出せませんでした: ${messageOf(error)}\n`)
    return false
  }
  io.stdout.write(`${path} へ書き出しました\n`)
  return true
}

/**
 * @param {AsyncIterable<import('../core/app.js').Element>} elements 一回の実行の結果の列（何度でも、最初から読める）
 * @returns {Promise<import('../core/app.js').Element | null>} 最初の要素
 */
async function firstOf(elements) {
  for await (const element of elements) return element
  return null
}

/**
 * `--項目 値` の並びを読む。
 * @param {readonly string[]} tokens
 * @param {readonly string[]} [valueless] 値を取らない引数の名前（確かめ済みの印）
 * @returns {{ ok: true, value: Map<string, string>, switches: Set<string> } | { ok: false, message: string }}
 *   value は、値を取る引数。switches は、渡された、値を取らない引数
 */
function parseFlags(tokens, valueless = []) {
  /** @type {Map<string, string>} */
  const flags = new Map()
  /** @type {Set<string>} */
  const switches = new Set()
  for (let index = 0; index < tokens.length; index += 2) {
    const flag = tokens[index]
    // NOTE: 値や、形の合わない引数は出力に写さない（秘密を誤って引数に書いた場合に備える）
    if (!flag.startsWith('--') || flag.length === 2) return { ok: false, message: '引数は --項目 値 の形で渡します' }
    const name = flag.slice(2)
    if (valueless.includes(name)) {
      if (switches.has(name)) return { ok: false, message: `--${name} が二度渡されています` }
      switches.add(name)
      // 値を取らないので、次の引数は、次の項目
      index -= 1
      continue
    }
    if (index + 1 >= tokens.length) return { ok: false, message: `--${name} の値がありません` }
    if (flags.has(name)) return { ok: false, message: `--${name} が二度渡されています` }
    flags.set(name, tokens[index + 1])
  }
  return { ok: true, value: flags, switches }
}

/**
 * 対話モードの1行を引数に分ける。空白で区切り、引用符で囲んだ部分は一つの値にする。
 * 二重引用符の中では \" \\ \n が使える。
 * @param {string} line
 * @returns {{ ok: true, value: string[] } | { ok: false, message: string }}
 */
function tokenize(line) {
  /** @type {string[]} */
  const tokens = []
  /** @type {string | null} */
  let current = null
  /** @type {string | null} */
  let quote = null
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (quote === null && (char === '"' || char === "'")) {
      quote = char
      current ??= ''
    } else if (quote === null && /\s/.test(char)) {
      if (current !== null) tokens.push(current)
      current = null
    } else if (char === quote) {
      quote = null
    } else if (quote === '"' && char === '\\' && index + 1 < line.length) {
      index += 1
      current += line[index] === 'n' ? '\n' : line[index]
    } else {
      current = (current ?? '') + char
    }
  }
  if (quote !== null) return { ok: false, message: '引用符が閉じられていません' }
  if (current !== null) tokens.push(current)
  return { ok: true, value: tokens }
}

/**
 * @typedef {(entityName: string, thing: unknown) => string | null} NameOf ものの呼び名を、コアに聞く関数（Session の nameOf）
 */

/**
 * 値を、形から決めた文字列にする。項目は表示名（title）で、選択肢は表示名で出す。呼び名を持つものは、その項目の前の行に、呼び名を出す。
 * @param {Shape} shape
 * @param {unknown} value project を通した値
 * @param {NameOf} nameOf
 * @returns {string} 末尾に改行の無い、1行以上の文字列
 */
function render(shape, value, nameOf) {
  if (shape.kind === 'optional') return render(shape.inner, value, nameOf)
  if (value === null || value === undefined) return NONE
  /** @param {string} text ものの項目 @returns {string} 呼び名を持つものなら、呼び名の行を前に足したもの */
  const named = (text) => {
    const called = (shape.kind === 'object' || shape.kind === 'variant') && shape.entity !== undefined ? nameOf(shape.entity, value) : null
    return called === null ? text : `${sanitize(called)}\n${text}`
  }
  switch (shape.kind) {
    case 'choice':
      return sanitize(shape.choices.find((choice) => choice.value === value)?.label ?? String(value))
    case 'object':
      return named(renderFields(shape, /** @type {Record<string, unknown>} */ (value), null, nameOf))
    case 'variant': {
      const record = /** @type {Record<string, unknown>} */ (value)
      const found = shape.cases.find((candidate) => candidate.value === record[shape.tag])
      if (found === undefined) return sanitize(JSON.stringify(value))
      // どのパターンかを表示名で1行目に出し、見分ける項目そのものは繰り返さない
      return named([sanitize(found.label), renderFields(found.shape, record, shape.tag, nameOf)].filter((text) => text !== '').join('\n'))
    }
    case 'list': {
      const items = /** @type {unknown[]} */ (value)
      return items.length === 0 ? '（0件）' : items.map((item) => `- ${indent(render(shape.item, item, nameOf)).slice(2)}`).join('\n')
    }
    case 'record': {
      const entries = Object.entries(value)
      return entries.length === 0 ? NONE : entries.map(([key, inner]) => labelled(sanitize(key), shape.value, inner, nameOf)).join('\n')
    }
    case 'richText':
      // 文章だけを、:name: を残した文字のまま出す。画像の URL は出さない
      return sanitize(/** @type {{ text: string }} */ (value).text)
    default:
      return sanitize(String(value))
  }
}

/**
 * @param {ObjectShape} shape
 * @param {Record<string, unknown>} value
 * @param {string | null} skippedKey 出さない項目
 * @param {NameOf} nameOf
 */
function renderFields(shape, value, skippedKey, nameOf) {
  return shape.fields.filter((field) => field.key !== skippedKey && !field.writeOnly)
    .map((field) => labelled(field.shape.label ?? field.key, field.shape, value[field.key], nameOf)).join('\n')
}

/** @param {string} label @param {Shape} shape @param {unknown} value @param {NameOf} nameOf */
function labelled(label, shape, value, nameOf) {
  const text = render(shape, value, nameOf)
  const nested = ['object', 'list', 'record', 'variant'].includes(unwrap(shape).kind) && value !== null && value !== undefined
  return text.includes('\n') || nested ? `${label}:\n${indent(text)}` : `${label}: ${text}`
}

/**
 * @param {string} name アプリの名前
 * @param {readonly View[]} views
 * @param {readonly Zone[] | null} zones 配置。無ければ、present の順に並べる
 * @returns {string}
 */
function help(name, views, zones) {
  /** @param {View} view */
  const block = (view) => (view.type === 'operation' ? operationHelp(view, views) : view.external === undefined ? `${kebab(view.name)}\n    ${titleOf(view)}（状態）` : stateHelp(view, view.external, views))
  /** @type {Set<string>} */
  const shown = new Set()
  const blocks = zones === null ? views.map(block) : zones.flatMap((zone) => chapter(zone, views, block, shown))
  const interactive = `${INTERACTIVE}\n    標準入力から1行に1コマンドを読み、同じ実行コンテクストで順に実行する。行末に & を付けたコマンドは、終わるのを待たずに次の行へ進む。help の1行は、その時点のヘルプを出す`
  return `${[name, ...blocks, interactive].join('\n\n')}\n`
}

/**
 * 区画を、ヘルプの章にする。区画の名前の行の下に、コマンドを字下げして並べる。主な操作は、強調するかに依らず、章の先頭に出し、
 * 状態に付く操作と状態は、その状態のコマンドの下に、もう一段字下げして続ける。名前の無い区画は、章にせずに並べる。
 * @param {Zone} zone
 * @param {readonly View[]} views
 * @param {(view: View) => string} block コマンド1つ分のヘルプ
 * @param {Set<string>} [shown] ここまでの章に出したコマンドの、宣言の名前。同じコマンドを、2度は出さない
 * @returns {string[]} 空行で区切って並べる、ひとかたまりずつ
 */
function chapter(zone, views, block, shown = new Set()) {
  /** @param {string} atomName @param {number} depth 字下げの段数 */
  const entry = (atomName, depth) => {
    // ものの操作は、そのものを含む状態すべてに付いている。コマンドは1つなので、最初の所にだけ出す
    if (shown.has(atomName)) return []
    shown.add(atomName)
    return views.filter((view) => view.name === atomName).map((view) => indent(block(view), depth))
  }
  const depth = zone.name === null ? 0 : 1
  const entries = zone.items
    .toSorted((left, right) => Number(right.name === zone.primary) - Number(left.name === zone.primary))
    .flatMap((item) => [...entry(item.name, depth), ...item.attached.flatMap((attachment) => entry(attachment.name, depth + 1))])
  return zone.name === null ? entries : [[sanitize(zone.name), ...entries].join('\n\n')]
}

/** @param {View} view */
const titleOf = (view) => (view.text.purpose === null ? view.text.name : `${view.text.name} — ${view.text.purpose}`)

/**
 * 外から読む状態のヘルプ。引数は、操作と同じ決まりでオプションにし、続きのある一覧には、続きを読むオプションを足す。
 * @param {StateView} view
 * @param {NonNullable<StateView['external']>} external
 * @param {readonly View[]} views
 */
function stateHelp(view, external, views) {
  const { usage, notes, secretNotes } = inputHelp(kebab(view.name), fieldsOf(external.input), external.refs, views)
  const pages = external.pages.map((toward) => `[--${toward} <項目を見分ける値>]`)
  const pageNotes = external.pages.map((toward) => `--${toward}: ${toward === 'after' ? '続きを読む。この項目の次から' : '続きを読む。この項目の手前'}`)
  const watched = external.watched ? ['対話モードでは、変化が届いたら知らせる'] : []
  return [[...usage, ...pages].join(' '), ...[`${titleOf(view)}（状態）`, ...notes, ...secretNotes, ...pageNotes, ...watched].map((line) => `    ${line}`)].join('\n')
}

/**
 * 入力（操作の入力と、外から読む状態の引数）の、使い方の行の部品と、引数の説明の行。
 * @param {string} command コマンドの名前
 * @param {readonly Field[]} fields 入力の項目
 * @param {Readonly<Record<string, import('../core/app.js').EntityRefView>>} refs そのうち、ものを指すもの
 * @param {readonly View[]} views
 * @returns {{ usage: string[], notes: string[], secretNotes: string[] }}
 */
function inputHelp(command, fields, refs, views) {
  const usage = [command]
  /** @type {string[]} */
  const notes = []
  /** @type {string[]} */
  const secretNotes = []
  for (const { key, shape, required } of fields) {
    const base = unwrap(shape)
    if (isSecret(base)) {
      secretNotes.push(`${shape.label ?? key} は、標準入力の次の1行から読む`)
      continue
    }
    const flag = kebab(key)
    const reference = refs[key]
    const forms = [
      `--${flag} <${reference === undefined ? placeholder(base) : pointedOf(reference, views)}>`,
      ...(acceptsFile(base) ? [`--${fileFlagOf(key)} <パス>`] : []),
    ].join(' | ')
    // 省けるかどうかは required から決める。null を渡せるだけの必須の項目は、囲まない
    usage.push(!required ? `[${forms}]` : forms.includes(' | ') ? `(${forms})` : forms)
    const detail = reference !== undefined ? whereOf(reference, views) : detailOf(base)
    if (shape.label !== null || detail !== '') notes.push(`--${flag}: ${(shape.label ?? '') + detail}`)
  }
  return { usage, notes, secretNotes }
}

/**
 * @param {OperationView} view
 * @param {readonly View[]} views 同じ呼び出し元の、すべての表現。結果を渡せるコマンドを、コアに聞くために渡す
 */
function operationHelp(view, views) {
  const fields = inputFieldsOf(view)
  const { usage, notes, secretNotes } = inputHelp(kebab(view.name), fields, view.refs, views)
  if (view.yields !== null && acceptsFile(unwrap(shapeOf(view.yields))) && !fields.some((field) => field.key === 'out')) usage.push('[--out <パス>]')
  if (view.confirm !== undefined) usage.push(`[--${YES}]`)
  return [usage.join(' '), ...[titleOf(view), ...notes, ...secretNotes, ...firstNote(view[FIRST]), ...itemNote(view, views), ...wordNotes(view, views)].map((line) => `    ${line}`)].join('\n')
}

/**
 * 操作に書いた、語の一式・段 2 の語（済むと成り立つこと・確かめ・重み）と、そこから導いたもの（排他な操作の組）を伝える行。
 * @param {OperationView} view
 * @param {readonly View[]} views
 * @returns {string[]} どの語も書いていない操作は空
 */
function wordNotes(view, views) {
  const ensured = ensuresNotes(view, views, (field) => `--${kebab(field)}`)
  const exclusive = exclusiveWith(view, views).map(({ label, others }) => `どちらか一方だけ実行できるコマンド: ${others.map(kebab).join('、')}（${label} について）`)
  const confirm = view.confirm === undefined ? [] : [
    'question' in view.confirm ? `実行の前に確かめる: ${sanitize(view.confirm.question)}` : '実行の前に確かめることがある（入力による）',
    `--${YES}: 確かめを済ませたものとして実行する（対話モードでは、付けなければ、問う）`,
  ]
  return [...ensured, ...exclusive, ...confirm, ...(view.weight === undefined ? [] : [WEIGHT_NOTES[view.weight]])]
}

/**
 * 先に済ませる操作を、先に実行するコマンドとして伝える1行。ヘルプと、断るときの失敗の文言が、同じ文言を使う。
 * @param {readonly string[]} first コアが返した、先に済ませる操作の名前
 * @returns {string[]} 1つも無ければ空
 */
const firstNote = (first) => (first.length === 0 ? [] : [`先に実行するコマンド: ${first.map(kebab).join('、')}`])

/**
 * 結果が一覧の項目である操作の、どの一覧の項目かと、その結果を渡せるコマンドと引数を伝える1行。
 * @param {OperationView} view
 * @param {readonly View[]} views
 * @returns {string[]} 結果が一覧の項目でも、ものでもないか、その一覧（ものなら、そのものを含む状態のどれも）が、この呼び出し元に見えなければ空
 */
function itemNote(view, views) {
  const listName = view[ITEM_OF]
  const result = resultOf(view)
  // 結果のものを含む状態が1つも見えない呼び出し元には、ものの名前も、渡せるコマンドも出さない（渡しても、指す先を探せずに断られる）
  if (listName === null && (result === null || holdersOf(views, result.entity).length === 0)) return []
  const takers = takersOf(views, view).map((taker) => `${kebab(taker.operation)} --${kebab(taker.field)}`)
  // 結果が、もの（か、その並び）のときは、ものの名前で言う。一覧の項目のときは、一覧の名前で言う
  const subject = listName !== null ? `${kebab(listName)} の項目` : `${kebab(/** @type {NonNullable<typeof result>} */ (result).entity)}${result?.many ? ' の並び' : ''}`
  return [`結果: ${subject}${takers.length === 0 ? '' : `。渡せるコマンド: ${takers.join('、')}`}`]
}

/**
 * ものを指す引数の、値の説明。
 * @param {import('../core/app.js').EntityRefView} reference
 * @param {readonly View[]} views
 * @returns {string} 「もの の 見分ける項目」（複数なら、その JSON の配列）
 */
function pointedOf(reference, views) {
  const key = holdersOf(views, reference.entity)[0]?.key ?? 'id'
  // ものの種類の表示名（コアが、呼び名を宣言したものにだけ添える）があれば、ものの名前の前に出す
  const subject = reference.label === undefined ? kebab(reference.entity) : `${reference.label}（${kebab(reference.entity)}）`
  return `${subject} の ${key}${reference.many ? ' の JSON 配列' : ''}`
}

/**
 * @param {import('../core/app.js').EntityRefView} reference ものを指す引数
 * @param {readonly View[]} views
 * @returns {string} そのものが、どの状態にあるかと、指すものの条件。見えている状態に1つも無く、条件も無ければ空
 */
function whereOf(reference, views) {
  const holders = holdersOf(views, reference.entity).map((holder) => kebab(holder.state))
  const notes = [...(holders.length === 0 ? [] : [`${holders.join('、')} にあるもの`]), ...[conditionNote(reference, views)].filter((note) => note !== '')]
  return notes.length === 0 ? '' : `（${notes.join('。')}）`
}

/**
 * @param {OperationView} view
 * @returns {Field[]} 入力の項目。入力の無い操作は空
 */
function inputFieldsOf(view) {
  return fieldsOf(view.input)
}

/**
 * @param {import('../core/standard.js').JsonSchema | null} input 入力全体の JSON Schema（操作の入力か、外から読む状態の引数）
 * @returns {Field[]} 入力の項目。入力が無ければ空
 */
function fieldsOf(input) {
  // 入力の JSON Schema が項目の決まった object であることは、コアが確かめている
  return input === null ? [] : /** @type {ObjectShape} */ (shapeOf(input)).fields
}

/** @param {Shape} shape optional を外した形 */
function placeholder(shape) {
  switch (shape.kind) {
    case 'text': return shape.format === 'uri' ? 'URL' : '文字列'
    case 'boolean': return 'true|false'
    case 'choice': return shape.choices.map((choice) => String(choice.value)).join('|')
    case 'integer':
    case 'number': {
      const word = shape.kind === 'integer' ? '整数' : '数値'
      if (shape.min !== null && shape.max !== null) return `${word} ${shape.min}〜${shape.max}`
      if (shape.min !== null) return `${word} ${shape.min}以上`
      return shape.max === null ? word : `${word} ${shape.max}以下`
    }
    default: return 'JSON'
  }
}

/**
 * @param {Shape} shape optional を外した形
 * @returns {string} 選択肢やパターンの値と表示名の対応。値と表示名が同じなら空
 */
function detailOf(shape) {
  if (shape.kind === 'choice') {
    const named = shape.choices.filter((choice) => choice.label !== String(choice.value))
    return named.length === 0 ? '' : `（${named.map((choice) => `${String(choice.value)} = ${choice.label}`).join('、')}）`
  }
  if (shape.kind !== 'variant') return ''
  const cases = shape.cases.map((found) => {
    const rest = found.shape.fields.filter((field) => field.key !== shape.tag).map((field) => (field.required ? field.key : `${field.key}?`))
    return `${JSON.stringify(found.value)} = ${found.label} { ${rest.join(', ')} }`
  })
  return `（${shape.tag} で見分ける: ${cases.join('、')}）`
}

/**
 * 宣言の名前を、コマンドと引数に使う形にする。宣言の名前は英字始まりの英数字でハイフンを含まないので、別の名前が同じ形になることは無い。
 * @param {string} name
 * @returns {string} 大文字の前で区切った、小文字のハイフン区切り
 */
const kebab = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

/** @param {string} field ファイルでも渡せる入力項目の名前 @returns {string} パスを渡す引数の名前 */
const fileFlagOf = (field) => `${kebab(field)}-file`

/**
 * 入力項目の引数と、別の項目のファイル指定の引数が、同じ名前にならないこと（csvFile と、csv のファイル指定）。
 * @param {readonly View[]} views
 * @throws 重なる項目があるとき
 */
function assertFlagsAreDistinct(views) {
  for (const view of views) {
    if (view.type !== 'operation') continue
    const fields = inputFieldsOf(view)
    const taken = view.confirm === undefined ? undefined : fields.find((field) => kebab(field.key) === YES)
    if (taken !== undefined) throw new Error(`${view.name} の入力 ${taken.key} は、確かめ済みの印 --${YES} と重なります`)
    for (const { key } of fields.filter((field) => acceptsFile(unwrap(field.shape)))) {
      const clashing = fields.find((other) => kebab(other.key) === fileFlagOf(key))
      if (clashing !== undefined) throw new Error(`${view.name} の入力 ${clashing.key} は、${key} のファイル指定 --${fileFlagOf(key)} と重なります`)
    }
  }
}

/** @param {Shape} shape optional を外した形。ファイルとして渡せるか（contentMediaType のある文字列） */
const acceptsFile = (shape) => shape.kind === 'text' && shape.mediaType !== null

/** @param {Shape} shape optional を外した形。引数で受けず、出力もしない入力か（writeOnly の文字列） */
const isSecret = (shape) => shape.kind === 'text' && shape.secret

/** @param {string} text @param {number} [depth] 字下げの段数 */
const indent = (text, depth = 1) => text.split('\n').map((line) => `${'  '.repeat(depth)}${line}`).join('\n')

/** @param {string} text */
const sanitize = (text) => text.replace(CONTROL_CHARACTERS, '\uFFFD')

/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : '不明なエラー')

/**
 * 使い方の誤りを標準エラーへ伝える。
 * @param {Io} io
 * @param {string} message
 * @returns {null}
 */
function refuse(io, message) {
  io.stderr.write(`使い方の誤り: ${message}\n`)
  io.exitCodes.add(FAILED_EXIT_CODE)
  return null
}

/**
 * 操作や読取の失敗を標準エラーへ伝える。先に済ませる操作が添えられていれば、先に実行するコマンドを、次の行に添える。
 * @param {Io} io
 * @param {ElementError | { code: string, message: string }} error
 * @returns {false}
 */
function reportError(io, error) {
  const issues = ('issues' in error ? error.issues ?? [] : [])
    .map((issue) => `  ${issue.path.length === 0 ? '入力' : `--${[kebab(String(issue.path[0])), ...issue.path.slice(1)].join('.')}`}: ${sanitize(issue.message)}`)
  const first = firstNote(FIRST in error ? error[FIRST] ?? [] : []).map((line) => `  ${line}`)
  // 作者の断りが添えたもの。出どころ（サーバーの断りの名前と、見分ける値）と、待つ秒数
  const origin = 'origin' in error && error.origin !== null && error.origin !== undefined ? [`  出どころ: ${sanitize(error.origin.code)}${error.origin.id === null ? '' : `（id ${sanitize(error.origin.id)}）`}`] : []
  const waiting = 'retryAfter' in error && error.retryAfter !== undefined ? [`  待つ秒数: ${error.retryAfter}`] : []
  // 確かめが要る断りは、問いの文と、確かめ済みの印の渡し方を添える
  const asking = error.code === CONFIRMATION_REQUIRED ? [...('question' in error && error.question !== undefined ? [`  問い: ${sanitize(error.question)}`] : []), `  実行するなら、--${YES} を付けます`] : []
  const head = error.code === ALREADY_DONE ? '済んでいます' : error.code === CONFIRMATION_REQUIRED ? '確かめが要ります' : '失敗'
  io.stderr.write(`${[`${head}（${error.code}）: ${sanitize(error.message)}`, ...issues, ...origin, ...waiting, ...first, ...asking].join('\n')}\n`)
  io.exitCodes.add(Object.hasOwn(EXIT_CODES, error.code) ? EXIT_CODES[error.code] : FAILED_EXIT_CODE)
  return false
}
