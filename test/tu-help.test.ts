import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's strip-types test runner requires the explicit TypeScript extension.
import { loadTuModule } from './helpers/load-tu-module.ts'

const help = loadTuModule<typeof import('../src/lib/tu/help')>('src/lib/tu/help.ts')

test('TU help has unique articles, complete categories and valid related links', () => {
  const ids = help.TU_HELP_ARTICLES.map(article => article.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const category of help.TU_HELP_CATEGORIES) {
    assert.ok(help.TU_HELP_ARTICLES.some(article => article.category === category.id))
  }
  for (const article of help.TU_HELP_ARTICLES) {
    assert.ok(article.title && article.summary && article.steps.length)
    assert.ok(help.TU_HELP_CATEGORIES.some(category => category.id === article.category))
    for (const related of article.related) {
      assert.ok(ids.includes(related), `${article.id} links to missing ${related}`)
      assert.notEqual(related, article.id)
    }
  }
})

test('each TU page and workflow step has contextual help', () => {
  for (const context of ['overview', 'assignment', 'preparation', 'field', 'evidence', 'assessment', 'report', 'delivery'] as const) {
    const articles = help.recommendedTuHelp(context)
    assert.equal(articles.length, 3)
    assert.ok(articles.every(Boolean))
    assert.equal(new Set(articles.map(article => article.id)).size, articles.length)
  }
  assert.ok(help.recommendedTuHelp('delivery').some(article => article.id === 'finalize-blocked'))
})

test('TU help searches Swedish text, old labels, keywords and combined words', () => {
  assert.ok(help.searchTuHelp('arbetsnummer').some(article => article.id === 'assignment-number'))
  assert.ok(help.searchTuHelp('  FÖRE  GODKÄNNANDE ').some(article => article.id === 'early-start'))
  assert.deepEqual(help.searchTuHelp('godkannande'), help.searchTuHelp('godkännande'))
  assert.ok(help.searchTuHelp('brf').some(article => article.id === 'customer-object'))
  assert.ok(help.searchTuHelp('bild mitt i texten').some(article => article.id === 'inline-images'))
  assert.equal(help.searchTuHelp('obegriplig-sokstrang').length, 0)
  assert.equal(help.searchTuHelp('   ').length, help.TU_HELP_ARTICLES.length)
  assert.ok(help.searchTuHelp('', 'appearance').every(article => article.category === 'appearance'))
  assert.equal(help.searchTuHelp('arbetsnummer', 'appearance').length, 0)
})

test('help preserves the distinction between optional AI and approval requirements', () => {
  assert.match(help.TU_HELP_ARTICLES.find(article => article.id === 'manual-report')!.summary, /valfria/)
  assert.match(help.TU_HELP_ARTICLES.find(article => article.id === 'early-start')!.steps.join(' '), /kundgodkännande, uppdragsaccept och avstämning/)
  assert.match(help.TU_HELP_ARTICLES.find(article => article.id === 'resend-confirmation')!.note!, /ersätta/)
  assert.match(help.TU_HELP_ARTICLES.find(article => article.id === 'finalize-report')!.note!, /inte automatiskt ett mejl/)
})
