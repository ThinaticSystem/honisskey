/**
 * 決めごとのうち、ソースの文字列から機械的に確かめられる部分。
 * 近似の検査で、意味の上での分岐の有無まで証明するものではない。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { misskey } from './app/misskey/app.js'
import { reservation } from './app/reservation/app.js'
import { csv } from './app/csv/app.js'
import { job } from './app/job/app.js'
import * as jobSchemas from './app/job/schema.zod.js'
import { misskeyArranged } from './app/misskey/relations.js'
import { reservationArranged } from './app/reservation/relations.js'
import { jobArranged } from './app/job/relations.js'

const root = import.meta.dirname
const read = (...segments) => readFileSync(join(root, ...segments), 'utf8')
/** @param {string} directory @returns {string[]} テストと、テスト用の道具（*.fixture.js）を除いた .js */
const sources = (directory) => readdirSync(join(root, directory)).filter((name) => /\.js$/.test(name) && !/\.(test|fixture)\.js$/.test(name))

/** 入口のファイル名。main.js か、main.<変種>.js（build.js と同じ決まり） */
const ENTRY_FILE = /^main(?:\.[a-z][a-z0-9]*)?\.js$/

/** 宣言を列挙するためだけの、何もしないインフラ層 */
const definitions = [
  misskey({ storage: { load: () => null, save: () => {} }, api: {} }),
  reservation({ clock: () => 0, nextId: () => 'id', every: () => {} }),
  csv(undefined),
  job({ worker: {}, nextId: () => 'id', schemas: jobSchemas }),
]

/** アプリ名と、外へ present される操作・状態・変更対象の名前。項目名は一般的な語が多いので対象にしない */
const subjectNames = [...new Set(definitions.flatMap((definition) => {
  const views = definition.connect({ kind: 'person', client: null, identity: null }).describe()
  return [definition.name, ...views.flatMap((view) => [view.name, ...(view.type === 'operation' ? view.changes.map((change) => change.name) : [])])]
}))]

const HTML_ELEMENT = /<\/?(a|article|aside|button|div|dl|fieldset|footer|form|h[1-6]|header|img|input|label|li|main|nav|ol|option|output|p|pre|section|select|span|table|tbody|td|textarea|th|thead|tr|ul)(\s|>|\/)/
const targetVocabulary = [
  /\bdocument\b/i, /\bwindow\b/i, /\bprocess\b/i, /\bargv\b/i, /\bfetch\b/i, /localStorage/i,
  /\baria\b|aria-/i, /http/i, /webmcp/i, /globalThis/, /\bnavigator\b/i, HTML_ELEMENT,
]
/** 配置の指定、色や寸法、ターゲットごとの表現（画面の部品、ヘルプの章、OpenAPI のタグ）の語 */
const presentationVocabulary = [
  /\b(list|grid|table|row|column|flex|stack|sidebar|menu|tab|card|panel|accordion|collaps\w*|fold\w*)\b/i,
  /\b(colou?r|width|height|margin|padding|gap|px|rem|narrow|wide|theme)\b/i,
  /\b(section|heading|details|summary|button|form|main|aside|region|landmark)\b/i,
  /\b(chapter|help|usage|indent|tags?|openapi|cli|dom|rest)\b/i,
]
const nondeterminism = [/Date\.now/, /new Date\b/, /Math\.random/, /randomUUID/]
/** 先に済ませる操作の項目の名前を、じかに書いた所（項目の参照か、文字列）。配列を広げる ...first は数えない */
const DIRECT_FIRST = /(?<!\.)\.first\b|['"]first['"]/
/** 結果が項目である一覧の項目の名前を、じかに書いた所（項目の参照か、文字列）。関数の呼び出し itemOf(…) は数えない */
const DIRECT_ITEM_OF = /\.itemOf\b|['"]itemOf['"]/
/** 無くした観点の値の名前。大文字・小文字を問わず、語の一部でも見つける */
const REQUIRES_WORD = /requires/i
/** プラグインの束へ配る、ライブラリの入口。検証ライブラリごと 1 つに束ねる所なので、import してよい */
const LIBRARY_ENTRY = 'host/misskey.library.js'
const validationLibraries = [/['"]zod['"]/, /['"]valibot['"]/, /['"]arktype['"]/, /@valibot\//, /schema\/(zod|valibot|arktype)\.js/]

describe('決めごと（ソースの検査）', () => {
  test('題材の名前は、4つのアプリの宣言から取れている', () => {
    for (const name of ['misskey', 'reservation', 'csv', 'job', 'timeline', 'reserve', 'import', 'requestCancellation', 'ownPosts', 'clientConfiguration']) {
      assert.ok(subjectNames.includes(name), name)
    }
  })

  describe('コアとアダプターとホストのソースに、題材の名前の文字列が無い', () => {
    for (const directory of ['core', 'adapter', 'host']) {
      for (const file of sources(directory)) {
        test(`${directory}/${file}`, () => {
          const source = read(directory, file)
          const found = subjectNames.filter((name) => new RegExp(`['"\`]${name}['"\`]`).test(source))
          assert.deepEqual(found, [])
        })
      }
    }

    test('検査は、題材の名前の文字列を持つファイルを見つけられる', () => {
      assert.equal(/['"`]misskey['"`]/.test(read('app', 'misskey', 'app.js')), true)
    })
  })

  describe('コアとアダプターとホストのソースは、どの検証ライブラリも、ライブラリごとの部品も import しない', () => {
    for (const directory of ['core', 'adapter', 'host']) {
      for (const file of sources(directory).filter((name) => `${directory}/${name}` !== LIBRARY_ENTRY)) {
        test(`${directory}/${file}`, () => {
          const source = read(directory, file)
          assert.deepEqual(validationLibraries.filter((pattern) => pattern.test(source)).map(String), [])
        })
      }
    }

    test('検査は、検証ライブラリを import しているファイルを見つけられる', () => {
      assert.equal(validationLibraries.some((pattern) => pattern.test(read('schema', 'zod.js'))), true)
    })
  })

  describe('アプリの宣言（app.js と schema.*.js）に、ターゲットや実行環境の語と、時刻・乱数の直接の利用が無い', () => {
    for (const title of readdirSync(join(root, 'app'))) {
      for (const file of readdirSync(join(root, 'app', title)).filter((name) => name === 'app.js' || /^schema\.[a-z]+\.js$/.test(name))) {
        test(`app/${title}/${file}`, () => {
          // 決めごとの上の例外: アダプター宛ての設定の鍵は、宛先のアダプター名そのもの
          const source = read('app', title, file).replace(/^ {2}webmcp: \{.*\},$/m, '')
          const found = [...targetVocabulary, ...nondeterminism].filter((pattern) => pattern.test(source)).map(String)
          assert.deepEqual(found, [])
        })
      }
    }

    test('検査は、ターゲットの語を持つファイルを見つけられる', () => {
      assert.equal(targetVocabulary.some((pattern) => pattern.test(read('app', 'misskey', 'infra.js'))), true)
      assert.equal(targetVocabulary.some((pattern) => pattern.test(read('adapter', 'dom.js'))), true)
    })
  })

  describe('関係のファイル（app/<題>/relations.js）に、ターゲットや実行環境の語と、配置・色・寸法・部品の語が無い', () => {
    const titles = readdirSync(join(root, 'app')).filter((title) => readdirSync(join(root, 'app', title)).includes('relations.js'))

    test('関係を書いているのは misskey・job・reservation で、csv は書いていない', () => {
      assert.deepEqual(titles.toSorted(), ['job', 'misskey', 'reservation'])
    })

    for (const title of titles) {
      test(`app/${title}/relations.js`, () => {
        const source = read('app', title, 'relations.js')
        const found = [...targetVocabulary, ...presentationVocabulary, ...nondeterminism].filter((pattern) => pattern.test(source)).map(String)
        assert.deepEqual(found, [])
      })

      test(`app/${title}/relations.js が import するのは、コアの公開面と、同じ題の app.js だけ`, () => {
        const imported = [...read('app', title, 'relations.js').matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1])
        assert.deepEqual(imported, ['../../core/index.js', './app.js'])
      })
    }

    test('検査は、配置や部品の語を持つファイルを見つけられる', () => {
      assert.equal(presentationVocabulary.every((pattern) => pattern.test(read('adapter', 'dom.js'))), true)
    })
  })

  describe('関係のファイル（app/<題>/relations.js）は、名前を文字列で書かず、表に印を書かない', () => {
    const titles = readdirSync(join(root, 'app')).filter((title) => readdirSync(join(root, 'app', title)).includes('relations.js'))
    /** @param {string} source @returns {string[]} 関係の表（relate のテンプレート）の中身 */
    const tablesIn = (source) => [...source.matchAll(/\brelate`([^`]*)`/g)].map((match) => match[1])
    /** @param {string} table @returns {string} 表から、変数だけを置いた ${…} と、区切り・罫線・空白を除いた残り。正しい表では空 */
    const strayIn = (table) => table.replace(/\$\{[A-Za-z_$][\w$]*\}/g, '').replace(/[\s|:_.+]/g, '')
    /** @param {string} source @returns {string[]} group の members に書いたもののうち、build の引数から引いた原子（a.名前）でないもの */
    const nonAtomMembers = (source) => [...source.matchAll(/\bgroup\(\[([^\]]*)\]/g)]
      .flatMap((match) => match[1].split(',').map((member) => member.trim()).filter((member) => member !== ''))
      .filter((member) => !/^a\.[A-Za-z_$][\w$]*$/.test(member))

    for (const title of titles) {
      test(`app/${title}/relations.js の表にあるのは、変数（\${名前}）と、区切りと罫線だけ`, () => {
        assert.deepEqual(tablesIn(read('app', title, 'relations.js')).map(strayIn).filter((stray) => stray !== ''), [])
      })

      test(`app/${title}/relations.js は、まとまりの中身を、build の引数から引いた原子（a.名前）だけで書き、名前の文字列で引かない`, () => {
        const source = read('app', title, 'relations.js')
        assert.deepEqual(nonAtomMembers(source), [])
        assert.equal(/\ba\s*\[/.test(source), false, 'a["名前"] の形で引かない')
      })

      test(`app/${title}/relations.js は、観点（supports）を関数として呼ばず、relate をタグ付きテンプレートとしてだけ使う`, () => {
        const source = read('app', title, 'relations.js')
        assert.equal(/\b(supports|relate)\s*\(/.test(source), false)
      })

      test(`app/${title}/relations.js に、requires が無い（前提は、表に書かず、操作の実行条件と changes の宣言から読まれる）`, () => {
        assert.equal(REQUIRES_WORD.test(read('app', title, 'relations.js')), false)
      })
    }

    test('コアの公開面（core/index.js）と、関係を受けるコア（core/app.js）に、requires が無い', () => {
      assert.equal(REQUIRES_WORD.test(read('core', 'index.js')), false)
      assert.equal(REQUIRES_WORD.test(read('core', 'app.js')), false)
    })

    test('検査は、requires を書いたファイルを見つけられる', () => {
      assert.equal(REQUIRES_WORD.test("import { relate, supports, requires } from '../../core/index.js'"), true)
      assert.equal(REQUIRES_WORD.test('${timeline} | : ${requires}'), true)
      assert.equal(REQUIRES_WORD.test(read('core', 'arrangement.js')), true, '配置の規則の中では、宣言から読んだ前提を、この名前の変数で持つ')
    })

    test('関係の表を書いているのは misskey と job で、どの表にも、変数が置かれている', () => {
      const written = titles.filter((title) => tablesIn(read('app', title, 'relations.js')).length > 0)
      assert.deepEqual(written.toSorted(), ['job', 'misskey'])
      for (const title of written) assert.ok(tablesIn(read('app', title, 'relations.js')).every((table) => /\$\{\w+\}/.test(table)), title)
    })

    test('検査は、表に書いた文字列・印・式と、文字列で書いた中身を見つけられる', () => {
      assert.deepEqual(tablesIn("relate` | ${a}\n ${b} | yes`").map(strayIn), ['yes'])
      assert.deepEqual(tablesIn("relate` | ${a}\n ${b} | x`").map(strayIn), ['x'])
      assert.deepEqual(tablesIn("relate` | ${a}\n ${b} | ${'supports'}`").map(strayIn), ["${'supports'}"])
      assert.deepEqual(tablesIn('relate` | ${a}\n ${b} | ${supports}`').map(strayIn), [''])
      assert.deepEqual(nonAtomMembers("group([a.post, 'timeline', a['react']], { name: 'x' })"), ["'timeline'", "a['react'"])
    })
  })

  describe('配置を決める規則はコアの1か所（core/arrangement.js）にあり、ターゲットの語を含まない', () => {
    const person = { kind: 'person', client: null, identity: null }
    const arrangements = [
      misskeyArranged({ storage: { load: () => null, save: () => {} }, api: {} }),
      reservationArranged({ clock: () => 0, nextId: () => 'id', every: () => {} }),
      jobArranged({ worker: {}, nextId: () => 'id', schemas: jobSchemas }),
    ].map((definition) => definition.connect(person).arrange())

    test('core/arrangement.js のソースに、ターゲットや実行環境の語と、配置・色・寸法・部品の語が無い', () => {
      const source = read('core', 'arrangement.js')
      const found = [...targetVocabulary, ...presentationVocabulary].filter((pattern) => pattern.test(source)).map(String)
      assert.deepEqual(found, [])
    })

    test('core/arrangement.js は、ほかのどのファイルも import しない（宣言もスキーマも知らない）', () => {
      assert.equal(/^\s*import\s/m.test(read('core', 'arrangement.js')), false)
    })

    test('4題の配置のデータは、決まった鍵と、作者の書いた名前と、決まった語の値だけでできている', () => {
      /** @type {Set<string>} */
      const keys = new Set()
      /** @type {Set<unknown>} 作者の書いた名前（区画の名前、原子の名前）でない値 */
      const fixedValues = new Set()
      for (const zone of arrangements.flat()) {
        for (const key of Object.keys(zone)) keys.add(key)
        for (const flag of [zone.supporting, zone.awaited, zone.fulfilled, zone.emphasized]) fixedValues.add(flag)
        for (const item of zone.items) {
          for (const key of Object.keys(item)) keys.add(key)
          for (const attachment of item.attached) {
            for (const key of Object.keys(attachment)) keys.add(key)
            fixedValues.add(attachment.at)
          }
        }
      }

      assert.equal(arrangements.every((zones) => zones !== null && zones.length >= 2), true, '検査の対象に、配置が入っている')
      assert.deepEqual([...keys].toSorted(), ['at', 'attached', 'awaited', 'emphasized', 'fulfilled', 'items', 'name', 'nameFrom', 'primary', 'supporting'])
      assert.deepEqual([...fixedValues].map(String).toSorted(), ['each', 'false', 'true', 'whole'])
      const words = [...keys, ...[...fixedValues].map(String)].join(' ')
      assert.deepEqual([...targetVocabulary, ...presentationVocabulary].filter((pattern) => pattern.test(words)).map(String), [])
    })

    test('アダプターとホストは、関係の語彙（relations / group / relate / supports）を使わず、表も読まず、操作の実行条件（when）も、配置の規則の入力（原子の事実）も読まず、操作の changes も直接は読まない', () => {
      const files = [...sources('adapter').map((name) => ['adapter', name]), ...sources('host').map((name) => ['host', name])]
      const reading = [
        /\b(relations|relate|supports|requires)\b/, /\bgroup\s*\(/, /\.when\b/, /\bwhen\s*:/, /\b(derivedFrom|pointsTo|rereads|takesInput|ready|dependsOn|touches)\b/,
        /\.changes\b/, /\bderived\s*\(/,
        /core\/arrangement\.js['"]\s*$/m, /core\/table\.js/,
      ]
      const found = files.flatMap((segments) => reading.filter((pattern) => pattern.test(read(...segments).replace(/^\s*\*.*$/gm, ''))).map((pattern) => `${segments.join('/')}: ${pattern}`))
      assert.ok(files.length >= 8)
      // スタイルの対応の表は、関係の表と同じ読み方（core/table.js）で読む。読むのは dom.style.js だけで、関係の表は読まない
      assert.deepEqual(found, ['adapter/dom.style.js: /core\\/table\\.js/'])
    })

    test('dom・cli・rest は、配置を session の arrange() から読み、webmcp は読まない', () => {
      for (const name of ['dom.js', 'cli.js', 'rest.js']) assert.match(read('adapter', name), /\.arrange\(\)/, name)
      assert.equal(/arrange/.test(read('adapter', 'webmcp.js')), false)
    })

    test('関係の表の形を読むのは core/table.js だけで、それを import するのは core/app.js だけ。core/table.js は、ほかのどのファイルも import しない', () => {
      const importing = sources('core').filter((name) => /from\s+['"]\.\/table\.js['"]/.test(read('core', name)))
      assert.deepEqual(importing, ['app.js'])
      assert.equal(/^\s*import\s/m.test(read('core', 'table.js')), false)
      assert.equal(/strings\.raw/.test(read('core', 'app.js')), true, '検査の対象に、表を渡す所が入っている')
    })

    test('配置の種類（待たれている・役目を果たし終えた・強調）を決めるのは core/arrangement.js だけで、dom は、配置が返した値を読むだけ', () => {
      // 配置を読む所は、組み立て（dom.js）と、要件を作る部分（dom.requirement.js）に分かれている。
      // 要件を作る部分は、ためにあるか・待たれているかを、要件の事実として写す（スタイルの条件が読む）。写すのは1か所ずつで、畳む・強調の決め直しには使わない
      const dom = read('adapter', 'dom.js')
      const requirement = read('adapter', 'dom.requirement.js').replace(/^\s*\*.*$/gm, '')
      assert.match(dom, /zone\.fulfilled/)
      assert.match(requirement, /placed\.emphasized/)
      assert.equal(/\.(supporting|awaited)\b/.test(dom.replace(/^\s*\*.*$/gm, '')), false, '畳む・強調を、ためにあるか・待たれているかから、決め直さない')
      assert.deepEqual(requirement.match(/\.(supporting|awaited)\b/g), ['.supporting', '.awaited'], '要件を作る部分は、写すだけ')
    })

    test('検査は、関係の語彙を使うファイルと、実行条件や changes を読むファイルを見つけられる', () => {
      assert.equal(/\b(relations|relate|supports|requires)\b/.test(read('app', 'misskey', 'relations.js')), true)
      assert.equal(/\.when\b/.test(read('core', 'app.js')), true)
      assert.equal(/\.changes\b/.test(read('core', 'app.js')), true)
      assert.equal(/\b(dependsOn|touches)\b/.test(read('core', 'arrangement.js')), true)
    })

    test('先に済ませる操作を宣言から求めるのは core/app.js、まとまりどうしの前提を読むのは core/arrangement.js で、cli・rest・webmcp と、dom の要件を作る部分は、コアが返した項目を、コアの定数（FIRST）で読むだけ。dom の組み立て（dom.js）は読まない', () => {
      const withoutComments = (/** @type {string} */ source) => source.replace(/^\s*(\/\*\*|\*).*$/gm, '').replace(/\/\/.*$/gm, '')
      // dom は、押せない理由（コアが答えた断り）に添えられた、先に済ませる操作を、要件を作る部分（dom.requirement.js）で読む。describe の表現の分は、読まない
      for (const name of ['cli.js', 'rest.js', 'webmcp.js', 'dom.requirement.js']) {
        const source = withoutComments(read('adapter', name))
        assert.match(source, /\[FIRST\]/, name)
        assert.equal(DIRECT_FIRST.test(source), false, `${name}: 項目の名前を、じかに書かない`)
      }
      assert.deepEqual(withoutComments(read('adapter', 'dom.requirement.js')).match(/\[FIRST\]/g), ['[FIRST]'], 'dom.requirement.js が読むのは、断りに添えられた分の、1か所だけ')
      assert.equal(/FIRST/.test(withoutComments(read('adapter', 'dom.js'))) || DIRECT_FIRST.test(withoutComments(read('adapter', 'dom.js'))), false, 'dom.js')
      assert.deepEqual(['view.first', "error['first']", '...first', 'firstNote(view[FIRST])'].map((sample) => DIRECT_FIRST.test(sample)), [true, true, false, false], '検査は、じかに書いた項目の名前を見つけられる')
      assert.equal((read('core', 'app.js').match(/=\s*'first'/g) ?? []).length, 1, '項目の名前（仮）を決めるのは、core/app.js の1か所')
      assert.match(read('core', 'app.js'), /function firstOf\(/)
      assert.match(read('core', 'arrangement.js'), /function prerequisitesAmong\(/)
      assert.equal(/prerequisitesAmong|isCircular/.test(read('core', 'app.js')), false)
    })

    test('結果がどの一覧の項目かと、結果を渡せる操作を、宣言から読むのは core/app.js で、アダプターは、コアが返したもの（表現の項目と takersOf）を読むだけ。結果と一覧の対応を、自分で作り直さない', () => {
      const withoutComments = (/** @type {string} */ source) => source.replace(/^\s*(\/\*\*|\*).*$/gm, '').replace(/\/\/.*$/gm, '')
      // dom が describe の表現を読む所は、要件を作る部分（dom.requirement.js）にある。組み立て（dom.js）は、読まないことだけを確かめる
      for (const name of ['cli.js', 'rest.js', 'webmcp.js', 'dom.requirement.js', 'dom.js']) {
        const source = withoutComments(read('adapter', name))
        if (name !== 'dom.js') assert.match(source, /\[ITEM_OF\]/, name)
        assert.equal(DIRECT_ITEM_OF.test(source), false, `${name}: 項目の名前を、じかに書かない`)
        assert.equal(/isDeepStrictEqual|(schema|yields)\.items\b|\bitemOf\s*\(/.test(source), false, `${name}: 結果の形と、一覧の要素の形を比べない。itemOf も書かない`)
      }
      for (const name of ['cli.js', 'webmcp.js']) assert.match(withoutComments(read('adapter', name)), /\btakersOf\(views, view\)/, `${name}: 渡せる操作は、コアの関数に聞く`)
      for (const name of ['rest.js', 'dom.js', 'dom.requirement.js']) assert.equal(/takersOf/.test(withoutComments(read('adapter', name))), false, `${name}: 渡せる操作は、写さない`)
      assert.deepEqual(['view.itemOf', "view['itemOf']", 'itemOf(list)', 'view[ITEM_OF]'].map((sample) => DIRECT_ITEM_OF.test(sample)), [true, true, false, false], '検査は、じかに書いた項目の名前を見つけられる')
      assert.equal((read('core', 'app.js').match(/=\s*'itemOf'/g) ?? []).length, 1, '項目の名前（仮）を決めるのは、core/app.js の1か所')
      assert.equal((read('adapter', 'rest.js').match(/'x-item-of'/g) ?? []).length, 1, 'OpenAPI の独自キーの名前（仮）を決めるのは、rest.js の1か所')
      assert.equal(/x-item-of/.test(['cli.js', 'webmcp.js', 'dom.js', 'dom.requirement.js'].map((name) => withoutComments(read('adapter', name))).join('\n')), false)
      assert.match(read('core', 'app.js'), /export function takersOf\(/)
      assert.equal(/\blinks\b/.test(withoutComments(read('adapter', 'rest.js'))), false, 'OpenAPI の標準の links は、使わない')
    })

    test('試し書き: 4題の app.js のどれも、yields に itemOf を書いていない（reservation と job は、結果を、もの（予約、ジョブ）で書く）', () => {
      const itemYields = (/** @type {string} */ title) => (read('app', title, 'app.js').match(/\byields:\s*itemOf\((\w+)\)/g) ?? [])
      assert.deepEqual(['reservation', 'job', 'misskey', 'csv'].map(itemYields), [[], [], [], []])
      assert.deepEqual(read('app', 'reservation', 'app.js').match(/\byields:\s*\w+/g), ['yields: held', 'yields: held'])
      assert.deepEqual(read('app', 'job', 'app.js').match(/\byields:\s*localized\(schemas\.\w+\)/g), ['yields: localized(schemas.jobResult)', 'yields: localized(schemas.jobResult)'])
      for (const library of ['zod', 'valibot', 'arktype']) assert.equal(/\bprogress\b/.test(read('app', 'job', `schema.${library}.js`)), false, `schema.${library}.js: 使わなくなった受け渡しは、外してある`)
      assert.equal(/\bprogress\b/.test(read('app', 'job', 'app.js')), false)
    })

    test('webmcp が断るときの結果は、先に呼ぶツールの名前を、error の中の1か所にだけ持つ（結果の直下には持たない）', () => {
      const source = read('adapter', 'webmcp.js').replace(/^\s*(\/\*\*|\*).*$/gm, '').replace(/\/\/.*$/gm, '')
      assert.equal((source.match(/\[FIRST\]: NAMES_SCHEMA/g) ?? []).length, 1, '結果のスキーマが first を持つのは、error の中だけ')
      assert.equal(/error: last\.error, \[FIRST\]/.test(source), false)
      assert.match(source, /\{ \.\.\.last\.error, \[FIRST\]: /)
    })

    test('4題の app.js のうち、実行条件を持つのは misskey と csv と reservation で、どれも derived。job は実行条件を持たない。試し書き（第4版）: reservation の reserve は、呼び出し元に依る derived（signedIn）で、関数の実行条件と、関数の where は、どこにも無い', () => {
      const derivedWhen = (/** @type {string} */ title) => /\bwhen:\s*(configured|exportable|signedIn)\b/.test(read('app', title, 'app.js'))
      /** @param {string} title @returns {string[]} コメントを除いた、when: のあとに書かれたもの */
      const whens = (title) => [...read('app', title, 'app.js').replace(/^\s*(\/\*\*|\*).*$/gm, '').replace(/\/\/.*$/gm, '').matchAll(/\bwhen:\s*(.*)$/gm)].map((match) => match[1])
      assert.deepEqual(['misskey', 'csv', 'job', 'reservation'].map(derivedWhen), [true, true, false, true])
      assert.match(read('app', 'misskey', 'app.js'), /const configured = derived\(\[configuration\]/)
      assert.match(read('app', 'csv', 'app.js'), /const exportable = derived\(\[rows, problems\]/)
      assert.match(read('app', 'reservation', 'app.js'), /const signedIn = derived\(\[caller\]/)
      assert.match(read('app', 'reservation', 'app.js'), /const mine = derived\(\[caller\]/)
      assert.deepEqual([whens('job'), whens('reservation')], [[], ['signedIn,']])
      // where に書いてあるのは、スキーマか、derived か、check を入れた変数か、その場に書いた derived・check・スキーマ。関数（アロー関数、function）は、無い
      /** @type {string[]} */
      const functionWheres = readdirSync(join(root, 'app')).flatMap((title) => sources(join('app', title)).filter((name) => !name.endsWith('.test.js')).flatMap((name) => (
        [...read('app', title, name).replace(/^\s*(\/\*\*|\*).*$/gm, '').replace(/\/\/.*$/gm, '').matchAll(/\bwhere:\s*(\(|function\b|async\b|[A-Za-z_$][\w$]*\s*=>)/g)].map(() => `app/${title}/${name}`))))
      assert.deepEqual(functionWheres, [])
    })
  })

  describe('層の向き: アダプターを選ぶのは、ホストと入口（app/<題>/main*.js）だけ', () => {
    const importsFrom = (/** @type {string} */ layer) => new RegExp(`from\\s+['"][./]*(?:\\.\\./)*${layer}/`)
    /** @type {string[][]} app/ の、入口でもテストでもテスト用の道具でもないファイル（宣言、スキーマ、インフラ層） */
    const authored = readdirSync(join(root, 'app')).flatMap((title) => sources(join('app', title)).filter((name) => !ENTRY_FILE.test(name)).map((name) => ['app', title, name]))
    /** @type {string[][]} */
    const entries = readdirSync(join(root, 'app')).flatMap((title) => sources(join('app', title)).filter((name) => ENTRY_FILE.test(name)).map((name) => ['app', title, name]))

    for (const directory of ['core', 'adapter', 'host']) {
      for (const file of sources(directory)) {
        test(`${directory}/${file} は、アプリ（app/）を import しない`, () => {
          assert.equal(importsFrom('app').test(read(directory, file)), false)
        })
      }
    }

    for (const file of sources('core')) {
      test(`core/${file} は、アダプターもホストも import しない`, () => {
        assert.deepEqual(['adapter', 'host'].filter((layer) => importsFrom(layer).test(read('core', file))), [])
      })
    }

    for (const segments of authored) {
      test(`${segments.join('/')} は、アダプターもホストも import しない`, () => {
        assert.deepEqual(['adapter', 'host'].filter((layer) => importsFrom(layer).test(read(...segments))), [])
      })
    }

    test('どの題にも入口（main.js）があり、入口はアダプターを import して、core の start へ渡す', () => {
      assert.deepEqual(readdirSync(join(root, 'app')).filter((title) => !sources(join('app', title)).includes('main.js')), [])
      assert.ok(entries.length >= 4)
      for (const segments of entries) {
        assert.equal(importsFrom('adapter').test(read(...segments)), true, segments.join('/'))
        assert.match(read(...segments), /\bstart\(/, segments.join('/'))
        assert.equal(importsFrom('host').test(read(...segments)), false, segments.join('/'))
      }
    })

    test('関係を書いた題の入口は、関係を付けた組み立て関数（relations.js）を使い、書いていない題の入口は使わない', () => {
      const usesRelations = (/** @type {string[]} */ segments) => /from\s+['"]\.\/relations\.js['"]/.test(read(...segments))
      assert.deepEqual(entries.filter(usesRelations).map((segments) => segments.join('/')).toSorted(), [
        'app/job/main.arktype.js', 'app/job/main.js', 'app/job/main.valibot.js', 'app/misskey/main.js', 'app/reservation/main.js',
      ])
    })

    test('検査は、アプリを import しているファイルを見つけられる', () => {
      assert.equal(importsFrom('app').test(read('dist.browser.test.js')), true)
      assert.equal(importsFrom('app').test(read('adapter', 'apps.test.js')), true)
    })

    test('検査は、宣言のファイルを見落としていない', () => {
      assert.ok(authored.some((segments) => segments.join('/') === 'app/misskey/infra.js'))
      assert.ok(authored.some((segments) => segments.join('/') === 'app/job/schema.arktype.js'))
    })
  })

  describe('実行環境（process）に触れるのは、決めた場所だけ', () => {
    // cli のポートを process へ繋ぐ共有の部品と、待ち受けを続ける Node のホスト（host/rest.js）と、各アプリのインフラ層にだけ許す。
    // 入口（main*.js）とコマンドライン用のホストは、共有の部品を通して触れる
    const files = [
      ...sources('core').map((name) => ['core', name]),
      ...sources('adapter').filter((name) => name !== 'cli-process.js').map((name) => ['adapter', name]),
      ...sources('host').filter((name) => name !== 'rest.js').map((name) => ['host', name]),
      ...readdirSync(join(root, 'app')).flatMap((title) => sources(join('app', title)).filter((name) => name === 'app.js' || ENTRY_FILE.test(name)).map((name) => ['app', title, name])),
    ]
    // ファイル名（cli-process.js）の一部としての process は数えない
    const touchesProcess = /(?<![\w-])process\s*[.[]/
    for (const segments of files) {
      test(segments.join('/'), () => {
        assert.equal(touchesProcess.test(read(...segments)), false)
      })
    }

    test('検査は、process に触れているファイルを見つけられる', () => {
      assert.equal(touchesProcess.test(read('adapter', 'cli-process.js')), true)
    })
  })

  test('core・adapter・schema・host・app と build.js のソースに、default export が無く、class は dom のカスタム要素（面と、Lit で書く形の部品）の2つだけ', () => {
    const files = [
      ['build.js'],
      ...['core', 'adapter', 'schema', 'host'].flatMap((directory) => readdirSync(join(root, directory)).map((name) => [directory, name])),
      ...readdirSync(join(root, 'app')).flatMap((title) => readdirSync(join(root, 'app', title)).map((name) => ['app', title, name])),
    ].filter((segments) => segments.at(-1).endsWith('.js') && !segments.at(-1).endsWith('.test.js'))
    const found = files.filter((segments) => /^\s*(export\s+default\b|(export\s+)?class\s)/m.test(read(...segments))).map((segments) => segments.join('/'))
    assert.ok(files.length >= 20)
    assert.deepEqual(found, [])
    // COMPAT: カスタム要素は class でしか定義できない（dom.js の面 `return class extends HTMLElement` と、dom.lit.js の部品 `return class extends LitElement`）
    assert.equal(files.filter((segments) => /\bclass\s+extends\b/.test(read(...segments))).map((segments) => segments.join('/')).join(), 'adapter/dom.js,adapter/dom.lit.js')
  })

  test('コード・コメント・文書に、使わないと決めた語が無い', () => {
    const banned = ['\u63d0\u793a', '\u914d\u7dda', '\u30eb\u30fc\u30c6\u30a3\u30f3\u30b0']
    const files = [
      ...['core', 'adapter', 'schema', 'host', 'test-browser', join('test-browser', 'page')].flatMap((directory) => readdirSync(join(root, directory)).filter((name) => name.endsWith('.js')).map((name) => [directory, name])),
      ...readdirSync(join(root, 'app'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => [relative(root, entry.parentPath), entry.name]),
      ['build.js'], ['build.test.js'], ['dist.browser.test.js'], ['README.md'],
    ]
    const found = files.flatMap((segments) => banned.filter((word) => read(...segments).includes(word)).map((word) => `${segments.join('/')}: ${word}`))
    assert.deepEqual(found, [])
  })
})
