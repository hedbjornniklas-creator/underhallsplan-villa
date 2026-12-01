import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node strip-types requires the explicit TypeScript extension.
import { EB_PARTICIPANTS_INTRO_TEXT, hasEbManualParticipantsText } from '../src/lib/eb/reportText.ts'

test('attendance prose retains the actual standard introduction as its empty-roster baseline', () => {
  const intro = readFileSync(new URL('../src/content/standardtexts/eb/EB_REPORT_PARTICIPANTS_INTRO.txt', import.meta.url), 'utf8').trim()
  assert.equal(EB_PARTICIPANTS_INTRO_TEXT, intro)
  for (const text of ['', ' \r\n\t ', '-', '–', '—', '.', ':', ';', intro,
    ` \r\n${intro}\r\n `, `${intro}\n-`, `${intro}\n—`, intro.toLocaleUpperCase('sv-SE'), intro.replace(/ /g, '\n'), intro.slice(0, -1)]) {
    for (const contentMode of ['mixed', 'editable'] as const) {
      assert.equal(hasEbManualParticipantsText({ contentMode, text }), false, JSON.stringify({ contentMode, text }))
    }
  }
})

test('saved attendance prose is respected without parsing names, statuses or the wording chosen by the inspector', () => {
  for (const text of [
    'Beställarens ombud: Anna Exempel.\nEntreprenörens representanter: Bo Bygg och Carl Bygg.\nBesiktningsman: Dana Besiktning.',
    `${EB_PARTICIPANTS_INTRO_TEXT}\nAnna Exempel och Bo Bygg.`,
    'Kunden deltog digitalt. Entreprenören var inte närvarande.',
    'Ingen av parterna närvarade vid besiktningen.',
  ]) {
    const section = Object.freeze({ contentMode: 'mixed' as const, text })
    assert.equal(hasEbManualParticipantsText(section), true)
    assert.equal(hasEbManualParticipantsText({ ...section, contentMode: 'editable' }), true)
    assert.equal(hasEbManualParticipantsText({ ...section, contentMode: 'structured' }), false)
    assert.equal(hasEbManualParticipantsText({ text }), false)
    assert.equal(section.text, text, 'Do not rewrite the saved/free-text or frozen payload')
  }
})
