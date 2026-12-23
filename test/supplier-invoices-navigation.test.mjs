import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const panel = await readFile('src/components/tasks/ProjectSupplierInvoices.tsx', 'utf8')
const editor = await readFile('src/components/tasks/SupplierInvoicePanel.tsx', 'utf8')
const review = await readFile('src/components/tasks/ProjectInvoiceReview.tsx', 'utf8')

test('registered invoice navigation follows the filtered list across pagination boundaries', () => {
  assert.match(panel, /list\.findIndex\(i => i\.id === editor\.id\)/)
  assert.match(panel, /previous: list\[invoiceIndex - 1\]\?\.id/)
  assert.match(panel, /next: list\[invoiceIndex \+ 1\]\?\.id/)
  assert.match(panel, /setPage\(Math\.floor\(list\.findIndex\(i => i\.id === id\) \/ listView.pageSize\)\)/)
  assert.match(panel, /navigation=\{navigation\}/)
  for (const view of [editor, review]) {
    assert.match(view, /aria-label="Föregående faktura"/)
    assert.match(view, /aria-label="Nästa faktura"/)
  }
})

test('invoice navigation waits for confirmed saving and blocks concurrent switches and uploads', () => {
  const navigate = editor.slice(editor.indexOf('async function navigate('), editor.indexOf('const panel = useRef'))
  assert.match(navigate, /navigationBusy\.current \|\| uploadingRef\.current \|\| basisBusy \|\| pendingFile \|\| more/)
  assert.match(navigate, /if \(!await autosave\.flush\(\)\).*return/s)
  assert.ok(navigate.indexOf('await autosave.flush()') < navigate.indexOf('navigation.open(target)'))
  assert.match(panel, /d\.invoices\.map\(i => i\.id === invoice\.id \? invoice : i\)/)
})
