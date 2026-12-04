import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const view = readFileSync('src/components/tasks/ActionCaseItemSheet.tsx', 'utf8')
const css = readFileSync('src/components/tasks/action-case-costs.css', 'utf8')

test('calculation quantity and unit are read directly for every cost category without treating zero as missing', () => {
  assert.match(view, /data-label="Mängd \/ enhet"/)
  assert.match(view, /line\.quantity === null \? .*'Mängd saknas'/)
  assert.match(view, /line\.quantity\.toLocaleString\('sv-SE', \{ maximumFractionDigits: 10 \}\)\} \$\{line\.unit\}/)
  assert.match(view, /const columns = selectMode \? 7 : 6/)
  assert.doesNotMatch(view, /data-column="edit"/)
  assert.match(view, /colSpan=\{selectMode \? 4 : 3\}/)
})

test('the delete trigger owns a fixed column and compact rows keep secondary text inline', () => {
  assert.match(css, /\.gizmo-cost-row-delete-controls \{ [^}]*grid-template-columns: 72px 44px/)
  assert.match(css, /\.gizmo-cost-row-delete \{ grid-column: 2; grid-row: 1/)
  assert.match(css, /\.gizmo-cost-row-confirm \{ grid-column: 1; grid-row: 1/)
  assert.match(css, /\.gizmo-cost-name-content \{ display: flex;[^}]*min-height: 32px/)
  assert.match(css, /\.gizmo-cost-name-toggle \{ [^}]*text-overflow: ellipsis; white-space: nowrap/)
})

test('compact calculation layout keeps its own overflow and larger mobile/touch targets', () => {
  assert.match(css, /\.gizmo-cost-table-wrap \{ max-width: 100%; overflow-x: auto/)
  assert.match(css, /\.gizmo-cost-sheet \.gizmo-cost-table \{ min-width: 920px/)
  assert.match(css, /@media \(pointer: coarse\)/)
  assert.match(css, /\.gizmo-cost-sheet \.gizmo-cost-table \{ min-width: 0/)
  assert.match(view, /readOnly=\{locked\}/)
  assert.match(view, /auto=\{locked \? undefined : lineAuto\(line\)\}/)
})
