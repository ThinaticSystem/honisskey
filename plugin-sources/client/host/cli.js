#!/usr/bin/env node
/**
 * コマンドライン用のホスト。`node host/cli.js <app.html> [コマンド…]`
 * cli アダプターを持つ入口を用意してから、アプリの HTML を読み込む。
 */
import { createHost } from '../core/index.js'
import { failProcess, processArguments, processCli } from '../adapter/cli-process.js'
import { loadApp } from './load.js'

const [htmlPath, ...argv] = processArguments()

if (htmlPath === undefined) {
  failProcess('使い方: node host/cli.js <app.html> [コマンド…]', 2)
} else {
  try {
    await loadApp(htmlPath, createHost([processCli({ argv })]))
  } catch (error) {
    failProcess(error instanceof Error ? error.message : '起動に失敗しました', 1)
  }
}
