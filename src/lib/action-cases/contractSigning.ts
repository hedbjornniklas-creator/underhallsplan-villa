import type { ContractSigningVersion } from './customerOffers'

export function activeSigningVersion(versions?: ContractSigningVersion[]) {
  return versions?.find((version) => !version.releasedAt)
}
export function signingPdfFilename(version: Pick<ContractSigningVersion, 'id' | 'version'>) {
  return `Avtal-v${version.version}-${version.id.slice(0, 8)}.pdf`
}

export function currentSigningPdfFilename(title: string, revision: number) {
  const cleanTitle = title.normalize('NFC').replace(/[^\p{L}\p{M}\p{N} .(),&'-]+/gu, ' ').replace(/ +/g, ' ')
  const label = Array.from(cleanTitle.replace(/^[ .-]+/, '')).slice(0, 52).join('').replace(/[ .-]+$/, '')
  return ['Avtal för signering', label, `rev ${revision}.pdf`].filter(Boolean).join(' - ')
}

export function signingPdfContentDisposition(fileName: string) {
  const fallback = fileName.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-zA-Z0-9 .(),&'_-]/g, '_')
  const utf8 = encodeURIComponent(fileName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${fallback}"; filename*=UTF-8''${utf8}`
}
