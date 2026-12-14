'use client'

import { useEffect, useRef, useState } from 'react'
import { ExternalLink, X } from 'lucide-react'
import { FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT, type FortnoxSupplierInvoiceInboxEntry } from '@/lib/supplier-invoices/fortnoxImportContracts'
import { fortnoxInvoiceRequest } from './FortnoxSupplierInvoiceProjects'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'

type OriginalFile = { id: string; name: string }
const inlineImages = new Set(['image/jpeg', 'image/png', 'image/webp'])
const maxOriginalBytes = 20 * 1024 * 1024
const amountFormat = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function FortnoxSupplierInvoiceOriginals({ entry, onClose }: {
  entry: FortnoxSupplierInvoiceInboxEntry
  onClose: () => void
}) {
  const [files, setFiles] = useState<OriginalFile[] | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [preview, setPreview] = useState<File | string | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [listError, setListError] = useState('')
  const [previewError, setPreviewError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const endpoint = `${FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT}/${encodeURIComponent(entry.id)}/originals`
  const file = files?.find((item) => item.id === selectedId) ?? files?.[0]
  const fileUrl = file ? `${endpoint}/${encodeURIComponent(file.id)}` : ''
  const fileName = file?.name || 'Fakturans original'
  const amount = (ore: number | null | undefined) => typeof ore === 'number' ? `${amountFormat.format(ore / 100)} ${entry.currency}`.trim() : '–'
  const details = [
    ['Leverantör', entry.supplierName], ['Leverantörsnr', entry.supplierNumber], ['Leverantörens fakturanr', entry.invoiceNumber],
    ['OCR', entry.ocr], ['Fortnox-projekt', entry.projectNumber],
    ['Fakturadatum', entry.invoiceDate], ['Förfallodatum', entry.dueDate], ['Totalt inkl. moms', amount(entry.amountOre)],
    ['Moms', amount(entry.vatAmountOre)], ['Saldo i Fortnox', amount(entry.balanceOre)],
    ['Bokföring i Fortnox', entry.cancelled ? 'Makulerad' : entry.booked === true ? 'Bokförd' : entry.booked === false ? 'Obokförd' : null],
    ...(entry.credit ? [['Typ', 'Kreditfaktura']] : []), ...(entry.paymentPending ? [['Betalning i Fortnox', 'Under betalning']] : []),
  ]

  useEffect(() => { heading.current?.focus() }, [])

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
    void fortnoxInvoiceRequest<{ files: OriginalFile[] }>(endpoint, 'GET', undefined, signal)
      .then(({ files: originals }) => { if (!controller.signal.aborted) setFiles(originals) })
      .catch((failure) => {
        if (!controller.signal.aborted) setListError(failure instanceof Error ? failure.message : 'Originalen kunde inte hämtas.')
      })
    return () => controller.abort()
  }, [endpoint])

  useEffect(() => {
    if (!fileUrl) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
    let imageUrl: string | null = null
    setPreview(null)
    setPreviewError('')
    setLoadingPreview(true)
    void (async () => {
      try {
        const response = await fetch(fileUrl, { credentials: 'same-origin', cache: 'no-store', signal })
        if (!response.ok) {
          const result = await response.json().catch(() => null)
          throw new Error(result?.error || 'Fakturans original kunde inte hämtas.')
        }
        const contentType = response.headers.get('content-type')?.split(';')[0] ?? ''
        if (contentType !== 'application/pdf' && !inlineImages.has(contentType)) {
          await response.body?.cancel().catch(() => undefined)
          return
        }
        const data = await response.blob()
        if (controller.signal.aborted) return
        if (contentType === 'application/pdf') setPreview(new File([data], fileName, { type: contentType }))
        else {
          imageUrl = URL.createObjectURL(data)
          setPreview(imageUrl)
        }
      } catch (failure) {
        if (!controller.signal.aborted) setPreviewError(failure instanceof Error ? failure.message : 'Fakturans original kunde inte hämtas.')
      } finally {
        if (!controller.signal.aborted) setLoadingPreview(false)
      }
    })()
    return () => {
      controller.abort()
      if (imageUrl) URL.revokeObjectURL(imageUrl)
    }
  }, [fileName, fileUrl])

  return <section aria-label={`Original för faktura ${entry.givenNumber}`} className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 ref={heading} tabIndex={-1} className="text-sm font-semibold text-slate-900">Original · löpnummer {entry.givenNumber}</h3>
      <button type="button" className="inline-flex min-h-9 items-center gap-1 px-2 text-sm font-semibold text-slate-700" onClick={onClose}><X size={15} aria-hidden /> Stäng original</button>
    </div>
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]">
      <dl className="grid min-w-0 grid-cols-2 content-start gap-x-3 gap-y-2 self-start rounded-md border border-slate-200 bg-white p-2.5 text-sm">
        {details.map(([label, value]) => <div key={label} className="min-w-0">
          <dt className="text-xs font-medium text-slate-600">{label}</dt>
          <dd className="break-words text-slate-900">{value || '–'}</dd>
        </div>)}
      </dl>
      <div className="min-w-0 space-y-2">
        {listError ? <p role="alert" className="text-sm text-rose-800">{listError}</p>
          : files === null ? <p role="status" className="text-sm text-slate-600">Letar efter original i Fortnox…</p>
            : !file ? <p className="text-sm text-slate-600">Det finns inget bifogat original i Fortnox för fakturan.</p>
              : <>
                <div className="flex flex-wrap items-center gap-3">
                  {files.length > 1 && <label className="text-sm text-slate-700">Original
                    <select value={file.id} className="ml-2 min-h-9 max-w-full rounded-md border border-slate-300 bg-white px-2" onChange={(event) => setSelectedId(event.target.value)}>
                      {files.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </label>}
                  <a target="_blank" rel="noreferrer" href={fileUrl} className="inline-flex items-center gap-1.5 break-all text-sm font-semibold text-blue-800 underline"><ExternalLink size={15} aria-hidden /> Öppna {fileName}</a>
                </div>
                {loadingPreview ? <p role="status" className="text-sm text-slate-600">Hämtar originalet…</p>
                  : previewError ? <p role="alert" className="text-sm text-rose-800">{previewError}</p>
                    : preview instanceof File ? <SupplierInvoicePdfPreview source={preview} maxBytes={maxOriginalBytes} />
                      : preview ? <img src={preview} alt={fileName} className="mx-auto max-h-[34rem] max-w-full object-contain" />
                        : <p className="text-sm text-slate-600">Filtypen kan laddas ned från länken ovan.</p>}
              </>}
      </div>
    </div>
  </section>
}
