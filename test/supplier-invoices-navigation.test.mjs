import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const panel = await readFile('src/components/tasks/ProjectSupplierInvoices.tsx', 'utf8')

test('registered invoice navigation follows the filtered list across pagination boundaries', () => {
  assert.match(panel, /list\.findIndex\(i => i\.id === editor\.id\)/)
  assert.match(panel, /previous: list\[invoiceIndex - 1\]\?\.id/)
  assert.match(panel, /next: list\[invoiceIndex \+ 1\]\?\.id/)
  assert.match(panel, /setPage\(Math\.floor\(list\.findIndex\(i => i\.id === id\) \/ listView.pageSize\)\)/)
  assert.match(panel, /navigation=\{navigation\}/)
  assert.match(panel, /aria-label="Föregående faktura"/)
  assert.match(panel, /aria-label="Nästa faktura"/)
})

test('invoice navigation waits for confirmed saving and blocks concurrent switches and uploads', () => {
  const navigate = panel.slice(panel.indexOf('async function navigate('), panel.indexOf('const panel = useRef'))
  assert.match(navigate, /navigationBusy\.current \|\| uploadingRef\.current \|\| basisBusy \|\| pendingFile \|\| more/)
  assert.match(navigate, /if \(!await autosave\.flush\(\)\).*return/s)
  assert.ok(navigate.indexOf('await autosave.flush()') < navigate.indexOf('navigation.open(target)'))
  assert.match(panel, /d\.invoices\.map\(i => i\.id === invoice\.id \? invoice : i\)/)
})
