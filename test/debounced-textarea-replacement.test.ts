import { existsSync } from 'node:fs'
import test from 'node:test'
import { testTextareaReplacement } from './helpers/debounced-textarea-replacement-browser.mjs'

const chromePath = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'

test('explicit textarea replacements preserve flush, in-flight saves, draft protection and workflow locks',
  { skip: !existsSync(chromePath) }, async () => { await testTextareaReplacement() })
