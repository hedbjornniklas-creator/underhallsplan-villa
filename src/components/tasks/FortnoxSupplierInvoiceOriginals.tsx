'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import { FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT, type FortnoxSupplierInvoiceInboxEntry } from '@/lib/supplier-invoices/fortnoxImportContracts'
import { fortnoxInvoiceRequest } from './FortnoxSupplierInvoiceProjects'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'

type OriginalFile = { id: string; name: string; archived?: boolean }
const inlineImages = new Set(['image/jpeg', 'image/png', 'image/webp'])
const maxOriginalBytes = 20 * 1024 * 1024

type Entry = Pick<FortnoxSupplierInvoiceInboxEntry, 'id' | 'givenNumber'>
const Original = createContext<ReturnType<typeof useOriginal> | null>(null)

// Scope the download to the open invoice, including while its accounting form loads.
export function LoadFortnoxOriginal({ entry, children }: { entry: Entry; children: ReactNode }) {
  const value = useOriginal(entry)
  return <Original.Provider value={value}>{children}</Original.Provider>
}

export default function FortnoxSupplierInvoiceOriginals({ entry }: { entry: Entry }) {
  const shared = useContext(Original)
  return shared?.entry.id === entry.id ? <OriginalView {...shared} />
    : <StandaloneOriginal key={entry.id} entry={entry} />
}

function StandaloneOriginal({ entry }: { entry: Entry }) {
  const original = useOriginal(entry)
  return <OriginalView {...original} />
}

function useOriginal(entry: Entry) {
  const [files, setFiles] = useState<OriginalFile[] | null>(null)
  const [pending, setPending] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [preview, setPreview] = useState<File | string | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [listError, setListError] = useState('')
  const [previewError, setPreviewError] = useState('')
  const endpoint = `${FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT}/${encodeURIComponent(entry.id)}/originals`
  const file = files?.find((item) => item.id === selectedId) ?? files?.find(item => /\.pdf$/i.test(item.name)) ?? files?.[0]
  const fileUrl = file ? `${endpoint}/${encodeURIComponent(file.id)}` : ''
  const fileName = file?.name || 'Fakturans original'

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
    void fortnoxInvoiceRequest<{ files: OriginalFile[]; pending?: boolean }>(endpoint, 'GET', undefined, signal)
      .then(result => { if (!controller.signal.aborted) { setFiles(result.files); setPending(Boolean(result.pending)) } })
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

  return { entry, listError, files, file, pending, fileName, fileUrl, loadingPreview, previewError, preview, setSelectedId }
}

function OriginalView({ entry, listError, files, file, pending, fileName, fileUrl, loadingPreview, previewError, preview, setSelectedId }: ReturnType<typeof useOriginal>) {
  return <section aria-label={`Original för faktura ${entry.givenNumber}`} className="sir-original">
      <div className="sir-original-content">
        {listError ? <p role="alert" className="text-sm text-rose-800">{listError}</p>
          : files === null ? <p role="status" className="text-sm text-slate-600">Hämtar fakturaunderlag…</p>
            : !file ? <p className="text-sm text-slate-600">{pending ? 'Originalet finns ännu inte sparat i Gizmo.' : 'Det finns inget bifogat original i Fortnox för fakturan.'}</p>
              : <>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs text-slate-600">{file.archived ? 'Sparad i Gizmo' : 'Från Fortnox'}</span>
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
                      // eslint-disable-next-line @next/next/no-img-element -- This authenticated original is a browser-local blob.
                      : preview ? <img src={preview} alt={fileName} className="mx-auto max-h-[34rem] max-w-full object-contain" />
                        : <p className="text-sm text-slate-600">Filtypen kan laddas ned från länken ovan.</p>}
              </>}
      </div>
  </section>
}
