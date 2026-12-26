export type TuInlineImage = {
  id: string
  imageId: string
  caption: string
  // null follows the end of the text; 0 precedes it; otherwise after paragraph n.
  afterParagraph: number | null
}

export type TuResolvedInlineImage = TuInlineImage & { src: string }

export const TU_INLINE_IMAGE_MISSING_MESSAGE = 'En bild i rapporttexten saknas. Öppna Granska utlåtandet och välj bilden på nytt eller ta bort bildplaceringen.'

export function normalizeTuInlineImages(value: unknown): TuInlineImage[] {
  if (!Array.isArray(value)) return []
  const ids = new Set<string>()
  return value.flatMap((item, index) => {
    if (!item || typeof item !== 'object' || typeof item.imageId !== 'string' || !item.imageId.trim()) return []
    const baseId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `inline-${index + 1}`
    let id = baseId
    while (ids.has(id)) id += '-copy'
    ids.add(id)
    return [{
      id, imageId: item.imageId.trim(),
      caption: typeof item.caption === 'string' ? item.caption.slice(0, 1200) : '',
      afterParagraph: typeof item.afterParagraph === 'number' && Number.isFinite(item.afterParagraph)
        ? Math.max(0, Math.floor(item.afterParagraph)) : null,
    }]
  })
}

export function tuTextParagraphs(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/).map(item => item.trim()).filter(Boolean)
}

export function interleaveTuInlineImages<T extends TuInlineImage>(text: string, images: readonly T[] = []) {
  const paragraphs = tuTextParagraphs(text)
  const output: Array<{ kind: 'text'; text: string } | { kind: 'image'; image: T }> = []
  let pending: string[] = []
  for (let position = 0; position <= paragraphs.length; position++) {
    if (position > 0) pending.push(paragraphs[position - 1])
    const atPosition = images.filter(image => Math.min(image.afterParagraph ?? paragraphs.length, paragraphs.length) === position)
    if (!atPosition.length) continue
    if (pending.length) output.push({ kind: 'text', text: pending.join('\n\n') })
    pending = []
    for (const image of atPosition) output.push({ kind: 'image', image })
  }
  if (pending.length) output.push({ kind: 'text', text: pending.join('\n\n') })
  return output
}

export function resolveTuInlineImages(
  placements: readonly TuInlineImage[] | undefined,
  images: readonly { id: string; publicUrl: string }[]
): TuResolvedInlineImage[] {
  const available = new Map(images.map(image => [image.id, image.publicUrl]))
  return (placements ?? []).map(placement => {
    const src = available.get(placement.imageId)
    if (!src) throw new Error(TU_INLINE_IMAGE_MISSING_MESSAGE)
    return { ...placement, src }
  })
}

export function tuInlineImageIds(draft: unknown): string[] {
  if (!draft || typeof draft !== 'object' || !('sections' in draft) || !Array.isArray(draft.sections)) return []
  return draft.sections.flatMap(section => {
    if (!section || typeof section !== 'object') return []
    const parts = [section, ...(Array.isArray(section.subsections) ? section.subsections : [])]
    return parts.flatMap(part => normalizeTuInlineImages(part?.inlineImages).map(image => image.imageId))
  })
}
