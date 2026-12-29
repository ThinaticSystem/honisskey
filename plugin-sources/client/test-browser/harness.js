/**
 * ブラウザーのテストの土台。msie の土台を、この package のテスト用のページ（test-browser/page/）で使う
 */
import { join } from 'node:path'
import { openPage as openMsiePage } from 'msie/test-browser/harness.js'

export * from 'msie/test-browser/harness.js'

const pageDirectory = join(import.meta.dirname, 'page')

export const openPage = (t, title, options = {}) => openMsiePage(t, title, { pageDirectory, ...options })
