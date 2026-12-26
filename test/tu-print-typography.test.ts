import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
// @ts-expect-error Node strip-types requires explicit extensions.
import * as inlineImages from '../src/lib/tu/inlineImages.ts'

const source = readFileSync(new URL('../src/components/tu/TuPrintPagedDocument.tsx', import.meta.url), 'utf8')
const code = ts.transpileModule(`${source}\nexport { PartyRows };`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText
const loaded = { exports: {} as { PartyRows: ComponentType<{ rows: Array<{ label: string; value: string }> }> } }
const require = createRequire(import.meta.url)
new Function('require', 'module', 'exports', code)((name: string) => name === '@/lib/tu/inlineImages' ? inlineImages : require(name), loaded, loaded.exports)

function renderRow(label: string, value: string) {
  return renderToStaticMarkup(createElement(loaded.exports.PartyRows, { rows: [{ label, value }] }))
}

test('TU consistently labels the assignment number Uppdragsnummer', () => {
  for (const file of [
    '../src/components/tu/TuPrintPagedDocument.tsx',
    '../src/components/tu/TuPublicReportSnapshotView.tsx',
    '../src/components/tu/TuInvestigationEditorClient.tsx',
    '../src/lib/tu/reportDraftServer.ts',
    '../src/lib/tu/server.ts',
  ]) {
    const contents = readFileSync(new URL(file, import.meta.url), 'utf8')
    assert.match(contents, /uppdragsnummer/iu, file)
    assert.doesNotMatch(contents, /arbetsnummer/iu, file)
  }
})

test('inspector and customer email values use the same 12px type as ordinary contact values', () => {
  for (const [label, value] of [
    ['E-Post', 'inspector@example.test'],
    ['E-post', 'brf.boktryckaren1@example.test'],
    ['Telefon', '0700000000'],
  ]) {
    const html = renderRow(label, value)
    assert.match(html, /<dd class="[^"]*text-\[12px\]/u)
    assert.doesNotMatch(html, /text-\[10\.5px\]/u)
    assert.ok(html.includes(value))
  }
})

test('long email addresses wrap instead of becoming smaller or truncated', () => {
  const value = 'fornamn.efternamn.fastighetsforvaltning@bostadsrattsforening.example.test'
  const html = renderRow('E-post', value)
  assert.match(html, /<dd class="[^"]*min-w-0[^"]*text-\[12px\]/u)
  assert.match(html, /overflow-wrap:anywhere/u)
  assert.doesNotMatch(html, /text-\[10\.5px\]|truncate|overflow-hidden/u)
  assert.ok(html.includes(value))
})
