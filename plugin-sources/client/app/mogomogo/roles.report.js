/**
 * 役割ごとの控え（roles.test.js が書いた raw/*.json）の、元とこちらの差を並べる。通信しない。
 *
 * 流し方（控えと差の両方。内部 CA・負荷と lock の待ちまで）:
 *   app/mogomogo/roles.run.sh <結果の置き場> [新しい実行を始めない時刻 HH:MM]
 * 差だけを出し直す: node app/mogomogo/roles.report.js <結果の置き場>    # raw/diff.json と diff.txt
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** @param {string} text @param {[string, string][]} aliases 偽の利用者の違いを読み替える */
const normalize = (text, aliases) => aliases.reduce((found, [from, to]) => found.replaceAll(from, to), text)
  .replace(/\d{4}\/\d{1,2}\/\d{1,2}( \d{1,2}:\d{2}(:\d{2})?)?/g, '〔日時〕')
  .replace(/\d+(秒|分|時間|日)前|たった今/g, '〔前〕')
  .replace(/\b[0-9a-z]{16}\b/g, '〔id〕')

/** @param {string[]} from @param {string[]} remove */
const without = (from, remove) => {
  const rest = [...from]
  for (const item of remove) {
    const at = rest.indexOf(item)
    if (at !== -1) rest.splice(at, 1)
  }
  return rest
}

/** 場面 1 つを「取った物の名前 → 行の並び」にする */
function channels(scene, aliases) {
  /** @type {Record<string, string[]>} */
  const found = {}
  const put = (name, lines) => { found[name] = lines.map((line) => normalize(String(line), aliases)) }
  for (const [name, region] of Object.entries(scene.regions ?? {})) {
    put(`${name}:有無`, [region.found ? '在る' : '無い'])
    put(`${name}:口`, region.controls ?? [])
    put(`${name}:文`, region.text ?? [])
    put(`${name}:印`, region.marks ?? [])
  }
  for (const name of ['requests', 'keepAlive', 'notices', 'notifications']) if (Array.isArray(scene[name])) put(name, scene[name])
  for (const name of ['body', 'dialogs', 'popups', 'titles', 'folders', 'heard']) if (Array.isArray(scene[name])) put(name, scene[name])
  for (const name of ['links', 'launch', 'mogomogo']) if (Array.isArray(scene[name])) put(name, scene[name].map((link) => `${link.text} → ${link.href}${link.indicator ? ' [印]' : ''}`))
  for (const name of ['seconds', 'users', 'usersAfter', 'count', 'moreIndicator', 'found', 'failed', 'why', 'title', 'path']) if (scene[name] !== undefined) put(name, [JSON.stringify(scene[name])])
  // ほかの取り物（API の答えの控えなど）は、そのまま 1 行にする
  const handled = new Set(['regions', 'requests', 'keepAlive', 'notices', 'notifications', 'body', 'dialogs', 'popups', 'titles', 'folders', 'heard', 'links', 'launch', 'seconds', 'users', 'usersAfter', 'count', 'moreIndicator', 'found', 'failed', 'why', 'title', 'path', 'errors', 'http'])
  for (const [name, value] of Object.entries(scene)) if (!handled.has(name) && !(name === 'mogomogo' && Array.isArray(value))) put(name, [JSON.stringify(value)])
  put('例外', scene.errors ?? [])
  put('4xx5xx', scene.http ?? [])
  return found
}

/** 順も意味のある取り物（要求の並び・画面の文と口）。行の集まりが同じでも、並びが違えば違い */
const ORDERED = /^(requests|.*:(口|文))$/

/**
 * 場面 1 組の差。取った物の名前ごとに、片方にだけ在る行。行の集まりが同じで順だけ違う時は、order に両方の順。
 * @param {Record<string, unknown>} theirs 元の場面 @param {Record<string, unknown>} mine こちらの場面
 * @param {[string, string][]} [theirAliases] @param {[string, string][]} [myAliases]
 * @returns {Record<string, { source: string[], ours: string[], order?: true }>}
 */
export function differencesOf(theirs, mine, theirAliases = [], myAliases = []) {
  const left = channels(theirs, theirAliases)
  const right = channels(mine, myAliases)
  /** @type {Record<string, { source: string[], ours: string[], order?: true }>} */
  const difference = {}
  for (const name of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const onlySource = without(left[name] ?? [], right[name] ?? [])
    const onlyOurs = without(right[name] ?? [], left[name] ?? [])
    if (onlySource.length === 0 && onlyOurs.length === 0) {
      if (ORDERED.test(name) && JSON.stringify(left[name]) !== JSON.stringify(right[name])) difference[name] = { source: left[name], ours: right[name], order: true }
      continue
    }
    difference[name] = { source: onlySource, ours: onlyOurs }
  }
  return difference
}

/** @param {string} directory 控えの置き場。raw/*-source.json と -ours.json を読み、diff.json と diff.txt を書く */
export function report(directory) {
  const files = readdirSync(directory).filter((name) => name.endsWith('-source.json'))
  /** @type {Record<string, unknown>} */
  const result = {}
  /** @type {Map<string, string[]>} 同じ差は 1 行にまとめ、出た場面を並べる */
  const summary = new Map()
  for (const file of files.sort()) {
    const source = JSON.parse(readFileSync(join(directory, file), 'utf8'))
    let ours
    try { ours = JSON.parse(readFileSync(join(directory, file.replace('-source.json', '-ours.json')), 'utf8')) } catch {
      for (const key of Object.keys(source.scenes)) result[key] = { only: 'source' }
      continue
    }
    for (const key of new Set([...Object.keys(source.scenes), ...Object.keys(ours.scenes)])) {
      const theirs = source.scenes[key]
      const mine = ours.scenes[key]
      if (theirs === undefined || mine === undefined) {
        result[key] = { only: theirs === undefined ? 'ours' : 'source' }
        continue
      }
      const difference = differencesOf(theirs, mine, source.aliases, ours.aliases)
      result[key] = difference
      for (const [name, found] of Object.entries(difference)) {
        const lines = found.order === true ? [['順', `元=${found.source.join(' | ')} こちら=${found.ours.join(' | ')}`]] : [...found.source.map((line) => ['元', line]), ...found.ours.map((line) => ['こちら', line])]
        for (const [side, line] of lines) {
          const id = `${side} ${name} ${line}`
          summary.set(id, [...(summary.get(id) ?? []), key])
        }
      }
    }
  }
  writeFileSync(join(directory, 'diff.json'), `${JSON.stringify(result, null, 1)}\n`)
  writeFileSync(join(directory, 'diff.txt'), `${[...summary].sort((a, b) => a[0].localeCompare(b[0])).map(([line, keys]) => `${line}\t[${keys.length}] ${keys.slice(0, 4).join(' ')}`).join('\n')}\n`)
  return { scenes: Object.keys(result).length, lines: summary.size }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { scenes, lines } = report(join(process.argv[2] ?? '.', 'raw'))
  process.stdout.write(`場面 ${scenes}、差の行 ${lines}\n`)
}
