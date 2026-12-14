import { existsSync } from 'node:fs'
import test from 'node:test'
import { testEbMobileNoteSuggestions } from './helpers/eb-mobile-note-suggestions-browser.mjs'

const chromePath = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
test('EB mobile suggestions replace the live textarea and survive saves, delayed responses and reopening',
  { skip: !existsSync(chromePath) }, async () => { await testEbMobileNoteSuggestions() })
