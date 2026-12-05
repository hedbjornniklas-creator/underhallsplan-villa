import { existsSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Browser helper is native JavaScript.
import { testEbDashboardRefresh } from './helpers/eb-dashboard-refresh-browser.mjs'

const chromePath = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
test('EB refresh preserves populated, empty and filtered-empty layout at desktop and mobile sizes',
  { skip: !existsSync(chromePath) }, testEbDashboardRefresh)
