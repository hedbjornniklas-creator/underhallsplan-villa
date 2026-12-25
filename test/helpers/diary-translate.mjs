// Simulate the DOM replacement performed by browser translation, without a network service.
export async function submitTranslatedEntry(page) {
  await page.$eval('.diary-form-footer button[type=submit]', button => {
    const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT)
    const text = walker.nextNode()
    if (!text || text.textContent !== 'Skicka anteckning') throw new Error('Missing submit label')
    const translation = document.createElement('font')
    translation.textContent = 'Submit entry'
    text.replaceWith(translation)
  })
  await page.click('.diary-form-footer button[type=submit]')
}
